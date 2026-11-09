// Package tnet holds what the Windows sidecar and the Android library share: the CONNECT proxy into the tailnet.
package tnet

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"tailscale.com/tsnet"
)

var (
	cgnat = netip.MustParsePrefix("100.64.0.0/10")
	tsULA = netip.MustParsePrefix("fd7a:115c:a1e0::/48")
)

// IsTailnetHost says whether a host name or address belongs to a tailnet.
func IsTailnetHost(host string) bool {
	if strings.HasSuffix(strings.ToLower(strings.TrimSuffix(host, ".")), ".ts.net") {
		return true
	}
	ip, err := netip.ParseAddr(host)
	return err == nil && (cgnat.Contains(ip) || tsULA.Contains(ip))
}

// Proxy answers HTTP CONNECT. Tailnet hosts are dialled through Tailscale; other hosts are dialled directly only
// when AllowDirect is set (the phone app, whose web view sends all its traffic here), and refused otherwise.
type Proxy struct {
	Srv         *tsnet.Server
	AllowDirect bool
}

func (p *Proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodConnect {
		http.Error(w, "only CONNECT", http.StatusMethodNotAllowed)
		return
	}
	host, _, err := net.SplitHostPort(r.Host)
	if err != nil {
		http.Error(w, "bad address", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	var up net.Conn
	switch {
	case IsTailnetHost(host):
		up, err = p.Srv.Dial(ctx, "tcp", r.Host)
	case p.AllowDirect:
		up, err = (&net.Dialer{}).DialContext(ctx, "tcp", r.Host)
	default:
		http.Error(w, "only tailnet addresses", http.StatusForbidden)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	hj, ok := w.(http.Hijacker)
	if !ok {
		up.Close()
		return
	}
	down, buf, err := hj.Hijack()
	if err != nil {
		up.Close()
		return
	}
	down.Write([]byte("HTTP/1.1 200 Connection Established\r\n\r\n"))
	var once sync.Once
	closeBoth := func() { up.Close(); down.Close() }
	go func() {
		if n := buf.Reader.Buffered(); n > 0 {
			io.CopyN(up, buf, int64(n))
		}
		io.Copy(up, down)
		once.Do(closeBoth)
	}()
	io.Copy(down, up)
	once.Do(closeBoth)
}
