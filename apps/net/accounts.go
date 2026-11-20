package main

// Switching between Tailscale accounts, for the Tethernet app.
//
// Tailscale keeps one "profile" per account in the same state folder, so switching needs no restart: the device signs out of
// one tailnet and into another. These routes live on the loopback status port next to /status and are used only by the
// Tethernet hub (which checks that a person is signed in to Tethernet first). They are off unless TETHER_NET_TOKEN is set,
// require that token as a bearer token, and refuse any request that carries an Origin header (so a web page open in a
// browser can never reach them).

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn"
)

type account struct {
	ID        string `json:"id"`
	Login     string `json:"login"`
	Tailnet   string `json:"tailnet,omitempty"`
	DNSName   string `json:"dnsName,omitempty"`
	Current   bool   `json:"current"`
	SignedOut bool   `json:"signedOut,omitempty"`
}

func accountOf(p ipn.LoginProfile, current bool) account {
	return account{
		ID: string(p.ID), Login: p.Name, Tailnet: p.NetworkProfile.DisplayNameOrDefault(),
		DNSName: strings.TrimSuffix(p.NetworkProfile.MagicDNSName, "."), Current: current,
	}
}

// accountRoutes adds /accounts, /accounts/switch, /accounts/add, /accounts/remove and /accounts/signout to mux.
func accountRoutes(mux *http.ServeMux, lc *local.Client) {
	token := os.Getenv("TETHER_NET_TOKEN")
	guard := func(h func(w http.ResponseWriter, r *http.Request)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if token == "" {
				http.NotFound(w, r)
				return
			}
			if r.Header.Get("Origin") != "" {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			if subtle.ConstantTimeCompare([]byte(got), []byte(token)) != 1 {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			h(w, r)
		}
	}
	reply := func(w http.ResponseWriter, code int, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		json.NewEncoder(w).Encode(v)
	}
	fail := func(w http.ResponseWriter, code int, msg string) { reply(w, code, map[string]string{"error": msg}) }
	body := func(r *http.Request) map[string]string {
		var b map[string]string
		r.Body = http.MaxBytesReader(nil, r.Body, 4096)
		_ = json.NewDecoder(r.Body).Decode(&b)
		return b
	}
	post := func(h func(ctx context.Context, w http.ResponseWriter, b map[string]string)) http.HandlerFunc {
		return guard(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost {
				fail(w, http.StatusMethodNotAllowed, "POST only")
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
			defer cancel()
			h(ctx, w, body(r))
		})
	}

	mux.HandleFunc("/accounts", guard(func(w http.ResponseWriter, r *http.Request) {
		cur, all, err := lc.ProfileStatus(r.Context())
		if err != nil {
			fail(w, http.StatusServiceUnavailable, err.Error())
			return
		}
		out := []account{}
		for _, p := range all {
			a := accountOf(p, p.ID == cur.ID)
			out = append(out, a)
		}
		res := map[string]any{"accounts": out}
		if st, err := lc.Status(r.Context()); err == nil {
			res["state"] = st.BackendState
			if st.AuthURL != "" {
				res["authURL"] = st.AuthURL
			}
		}
		// A profile that has not finished signing in has no ID yet: show it as the current, unnamed one.
		if string(cur.ID) == "" {
			res["accounts"] = append(out, account{Current: true, SignedOut: true, Login: ""})
		}
		reply(w, http.StatusOK, res)
	}))

	mux.HandleFunc("/accounts/switch", post(func(ctx context.Context, w http.ResponseWriter, b map[string]string) {
		id := b["id"]
		if id == "" || len(id) > 64 {
			fail(w, http.StatusBadRequest, "Say which account.")
			return
		}
		if err := lc.SwitchProfile(ctx, ipn.ProfileID(id)); err != nil {
			fail(w, http.StatusBadRequest, "Couldn’t switch: "+err.Error())
			return
		}
		reply(w, http.StatusOK, map[string]bool{"ok": true})
	}))

	// Add another account: start an empty profile and a sign-in. The sign-in link then appears as authURL in /accounts.
	mux.HandleFunc("/accounts/add", post(func(ctx context.Context, w http.ResponseWriter, b map[string]string) {
		if err := lc.SwitchToEmptyProfile(ctx); err != nil {
			fail(w, http.StatusBadRequest, "Couldn’t start a new account: "+err.Error())
			return
		}
		if err := lc.StartLoginInteractive(ctx); err != nil {
			fail(w, http.StatusBadRequest, "Couldn’t start the sign-in: "+err.Error())
			return
		}
		reply(w, http.StatusOK, map[string]bool{"ok": true})
	}))

	// Restart the sign-in for the account that is waiting (for example when its link expired).
	mux.HandleFunc("/accounts/login", post(func(ctx context.Context, w http.ResponseWriter, b map[string]string) {
		if err := lc.StartLoginInteractive(ctx); err != nil {
			fail(w, http.StatusBadRequest, "Couldn’t start the sign-in: "+err.Error())
			return
		}
		reply(w, http.StatusOK, map[string]bool{"ok": true})
	}))

	mux.HandleFunc("/accounts/remove", post(func(ctx context.Context, w http.ResponseWriter, b map[string]string) {
		id := b["id"]
		cur, _, err := lc.ProfileStatus(ctx)
		if err != nil {
			fail(w, http.StatusServiceUnavailable, err.Error())
			return
		}
		if id == "" || len(id) > 64 {
			fail(w, http.StatusBadRequest, "Say which account.")
			return
		}
		if ipn.ProfileID(id) == cur.ID {
			fail(w, http.StatusBadRequest, "Switch to another account first; the one in use can’t be removed.")
			return
		}
		if err := lc.DeleteProfile(ctx, ipn.ProfileID(id)); err != nil {
			fail(w, http.StatusBadRequest, "Couldn’t remove it: "+err.Error())
			return
		}
		reply(w, http.StatusOK, map[string]bool{"ok": true})
	}))

	// Sign out of the account in use (it stays in the list and can be signed in again).
	mux.HandleFunc("/accounts/signout", post(func(ctx context.Context, w http.ResponseWriter, b map[string]string) {
		if err := lc.Logout(ctx); err != nil {
			fail(w, http.StatusBadRequest, "Couldn’t sign out: "+err.Error())
			return
		}
		reply(w, http.StatusOK, map[string]bool{"ok": true})
	}))
}
