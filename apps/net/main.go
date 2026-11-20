// tethernet-net: Tailscale built into Tethernet, so a computer doesn't need the Tailscale app installed.
//
// It joins the tailnet as its own device (using Tailscale's tsnet library) and:
//   - serves https://<hostname>.<tailnet>.ts.net and forwards it to the Tethernet hub on 127.0.0.1, adding who is
//     calling (Tailscale-User-Login, X-Forwarded-For) the same way `tailscale serve` does;
//   - answers GET /status on a loopback port with the same JSON as `tailscale status --json`, so the hub can list devices;
//   - offers an HTTP CONNECT proxy on loopback for the hub's outgoing calls: tailnet addresses (friends' hubs, workers)
//     through Tailscale, anything else (map tiles, location lookups) directly.
//
// It prints one JSON line per state change on stdout, e.g. {"state":"NeedsLogin","authURL":"https://login.tailscale.com/…"}.
package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"time"

	"tailscale.com/tsnet"

	"tethernet/net/tnet"
)

func main() {
	hostname := flag.String("hostname", "tethernet", "device name in the tailnet")
	stateDir := flag.String("state", "", "where this device's Tailscale keys are kept (required)")
	target := flag.String("target", "http://127.0.0.1:7777", "the Tethernet hub to forward to")
	statusAddr := flag.String("status", "127.0.0.1:7778", "loopback address for /status")
	proxyAddr := flag.String("proxy", "127.0.0.1:7779", "loopback address for the outbound CONNECT proxy")
	verbose := flag.Bool("v", false, "print Tailscale's own logs")
	exitWithStdin := flag.Bool("exit-with-stdin", false, "exit when stdin closes (set by the Tethernet app, so this never outlives it)")
	flag.Parse()
	if *stateDir == "" {
		log.Fatal("-state is required")
	}
	for _, a := range []string{*statusAddr, *proxyAddr} {
		if ap, err := netip.ParseAddrPort(a); err != nil || !ap.Addr().IsLoopback() {
			log.Fatalf("%s must be a loopback address", a)
		}
	}
	hub, err := url.Parse(*target)
	if err != nil || hub.Scheme != "http" {
		log.Fatalf("bad -target %q", *target)
	}

	if *exitWithStdin {
		go func() { io.Copy(io.Discard, os.Stdin); os.Exit(0) }()
	}

	srv := &tsnet.Server{Hostname: *hostname, Dir: *stateDir, Logf: func(string, ...any) {}}
	if *verbose {
		srv.Logf = log.Printf
	}
	if err := srv.Start(); err != nil {
		log.Fatal(err)
	}
	defer srv.Close()
	lc, err := srv.LocalClient()
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()

	go reportState(ctx, srv)

	// /status on loopback: the hub reads devices from here instead of the Tailscale CLI.
	go func() {
		mux := http.NewServeMux()
		mux.HandleFunc("/status", func(w http.ResponseWriter, r *http.Request) {
			st, err := lc.Status(r.Context())
			if err != nil {
				http.Error(w, err.Error(), http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(st)
		})
		accountRoutes(mux, lc) // switching accounts: see accounts.go
		log.Fatal(http.ListenAndServe(*statusAddr, mux))
	}()

	// Outbound CONNECT proxy on loopback, only to tailnet addresses.
	go func() {
		log.Fatal(http.ListenAndServe(*proxyAddr, &tnet.Proxy{Srv: srv, AllowDirect: true}))
	}()

	// Incoming: HTTPS on the tailnet, forwarded to the hub with the caller's identity.
	proxy := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(hub)
			pr.Out.Host = pr.In.Host // the hub checks Host against its allow-list
			for k := range pr.Out.Header {
				if strings.HasPrefix(strings.ToLower(k), "tailscale-") {
					pr.Out.Header.Del(k) // never trust identity headers sent by the caller
				}
			}
			pr.Out.Header.Del("X-Forwarded-For")
			ip, _, _ := net.SplitHostPort(pr.In.RemoteAddr)
			pr.Out.Header.Set("X-Forwarded-For", ip)
			pr.Out.Header.Set("X-Forwarded-Proto", "https")
			if who, err := lc.WhoIs(pr.In.Context(), pr.In.RemoteAddr); err == nil && who.UserProfile != nil {
				pr.Out.Header.Set("Tailscale-User-Login", who.UserProfile.LoginName)
				pr.Out.Header.Set("Tailscale-User-Name", who.UserProfile.DisplayName)
			} else {
				pr.Out.Header.Set("Tailscale-User-Login", "")
			}
		},
	}
	ln, err := srv.ListenTLS("tcp", ":443")
	if err != nil {
		log.Fatal(err)
	}
	httpSrv := &http.Server{Handler: proxy, ReadHeaderTimeout: 15 * time.Second, TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12}}
	log.Fatal(httpSrv.Serve(ln))
}

// reportState prints a JSON line whenever the login state, address or login link changes.
func reportState(ctx context.Context, srv *tsnet.Server) {
	lc, _ := srv.LocalClient()
	last := ""
	for {
		out := map[string]any{}
		if st, err := lc.Status(ctx); err == nil {
			out["state"] = st.BackendState
			if st.AuthURL != "" {
				out["authURL"] = st.AuthURL
			}
			if st.Self != nil {
				out["dnsName"] = strings.TrimSuffix(st.Self.DNSName, ".")
				ips := []string{}
				for _, ip := range st.Self.TailscaleIPs {
					ips = append(ips, ip.String())
				}
				out["ips"] = ips
			}
		} else {
			out["state"] = "Starting"
		}
		b, _ := json.Marshal(out)
		if s := string(b); s != last {
			fmt.Println(s)
			last = s
		}
		time.Sleep(2 * time.Second)
	}
}
