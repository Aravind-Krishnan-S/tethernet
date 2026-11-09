//go:build android

// Package mobile is Tailscale built into the Tethernet Android app (bound with gomobile).
//
// The app calls Start once; it joins the tailnet as its own device and opens a CONNECT proxy on 127.0.0.1. The app's
// web view sends its traffic through that proxy, so it can open the hub at https://â€¦.ts.net without the Tailscale app.
// Like the Tailscale app's VPN, other apps on the phone could also use the proxy while it runs.
package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"tailscale.com/net/netmon"
	"tailscale.com/tsnet"

	"tethernet/net/tnet"
)

var (
	mu     sync.Mutex
	srv    *tsnet.Server
	port   int
	ifaces atomic.Value // []netmon.Interface, from SetNetwork
)

// Android 11+ doesn't let apps read the routing table (netlink), which is how Go lists network interfaces on Linux.
// The app lists them with Android's own API and hands them over through SetNetwork, as the Tailscale app does.
func init() {
	netmon.RegisterInterfaceGetter(func() ([]netmon.Interface, error) {
		v, _ := ifaces.Load().([]netmon.Interface)
		return v, nil
	})
}

// SetNetwork takes one line per interface: "name index mtu flags addr/bits addr/bitsâ€¦", where flags has
// u (up), l (loopback), p (point-to-point), m (multicast), b (broadcast); and the name of the current default interface.
// The app calls it before Start and whenever the phone's network changes.
func SetNetwork(desc, defaultIface string) error {
	var out []netmon.Interface
	for _, line := range strings.Split(strings.TrimSpace(desc), "\n") {
		f := strings.Fields(line)
		if len(f) < 4 {
			continue
		}
		idx, err1 := strconv.Atoi(f[1])
		mtu, err2 := strconv.Atoi(f[2])
		if err1 != nil || err2 != nil {
			return errors.New("bad interface line: " + line)
		}
		var flags net.Flags
		for _, c := range f[3] {
			switch c {
			case 'u':
				flags |= net.FlagUp | net.FlagRunning
			case 'l':
				flags |= net.FlagLoopback
			case 'p':
				flags |= net.FlagPointToPoint
			case 'm':
				flags |= net.FlagMulticast
			case 'b':
				flags |= net.FlagBroadcast
			}
		}
		var addrs []net.Addr
		for _, a := range f[4:] {
			if ip, ipnet, err := net.ParseCIDR(a); err == nil {
				ipnet.IP = ip
				addrs = append(addrs, ipnet)
			}
		}
		out = append(out, netmon.Interface{Interface: &net.Interface{Index: idx, MTU: mtu, Name: f[0], Flags: flags}, AltAddrs: addrs})
	}
	ifaces.Store(out)
	if defaultIface != "" {
		netmon.UpdateLastKnownDefaultRouteInterface(defaultIface)
	}
	return nil
}

// Start joins the tailnet (keys kept in dir) and returns the local proxy port. Calling it again returns the same port.
func Start(dir, hostname string) (int, error) {
	mu.Lock()
	defer mu.Unlock()
	if srv != nil {
		return port, nil
	}
	if dir == "" {
		return 0, errors.New("no state directory")
	}
	// Android apps get no HOME, cache or temp directory, and Tailscale's logging needs one of them; use app storage.
	for k, sub := range map[string]string{"HOME": "home", "XDG_CACHE_HOME": "cache", "TMPDIR": "tmp"} {
		if os.Getenv(k) == "" {
			p := filepath.Join(dir, sub)
			if err := os.MkdirAll(p, 0o700); err == nil {
				os.Setenv(k, p)
			}
		}
	}
	s := &tsnet.Server{Hostname: hostname, Dir: dir, Logf: func(string, ...any) {}}
	if err := s.Start(); err != nil {
		return 0, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		s.Close()
		return 0, err
	}
	go (&http.Server{Handler: &tnet.Proxy{Srv: s, AllowDirect: true}, ReadHeaderTimeout: 15 * time.Second}).Serve(ln)
	srv, port = s, ln.Addr().(*net.TCPAddr).Port
	return port, nil
}

// State returns {"state":â€¦, "authURL":â€¦, "dnsName":â€¦} as JSON, for the app to show sign-in or progress.
func State() string {
	mu.Lock()
	s := srv
	mu.Unlock()
	out := map[string]any{"state": "Stopped"}
	if s != nil {
		if lc, err := s.LocalClient(); err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			if st, err := lc.Status(ctx); err == nil {
				out["state"] = st.BackendState
				if st.AuthURL != "" {
					out["authURL"] = st.AuthURL
				}
				if st.Self != nil {
					out["dnsName"] = strings.TrimSuffix(st.Self.DNSName, ".")
				}
			} else {
				out["state"] = "Starting"
			}
		}
	}
	b, _ := json.Marshal(out)
	return string(b)
}
