// Tethernet desk helper: the Windows side of the desk panel's Control Deck (media, Core Audio, keys, displays, MIDI,
// sounds, PC-audio listening, device batteries). Compiled in-process by Windows PowerShell's Add-Type (C# 5, .NET
// Framework 4.x, no NuGet), so it uses no language feature newer than C# 5 and reaches WinRT through reflection.
// Protocol: one JSON object per line on stdin {id, method, args}; one per line on stdout {id, result} or {id, error}.
// Ported from PhoneBox's agent (MIT, (c) Ersin Koc): MediaMonitor.cs, AudioControl.cs, ControlDeck.Native.cs,
// ControlDeck.Windows.cs, KeySender.cs, PrivacyMonitor.cs, BatteryMonitor.cs.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using Microsoft.Win32;

namespace TetherDesk
{
    public static class Helper
    {
        static readonly object OutLock = new object();
        static StreamWriter Out;
        internal static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 };

        public static void Run()
        {
            Out = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            Out.AutoFlush = true;
            Out.NewLine = "\n";
            var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            Write(new Dictionary<string, object> { { "ready", true } });
            string line;
            while ((line = input.ReadLine()) != null)
            {
                var copy = line;
                // Remote-desktop input must keep its order (button down before up), so it runs here, in arrival order.
                if (copy.IndexOf("\"method\":\"input.", StringComparison.Ordinal) >= 0) { Handle(copy); continue; }
                // Each request on the pool: a slow media call must not hold up a volume change.
                ThreadPool.QueueUserWorkItem(delegate { Handle(copy); });
            }
            // stdin closed: the hub is gone, so nothing may keep playing or capturing.
            try { Sound.StopAll(); } catch { }
            try { Listen.StopAll(); } catch { }
            Environment.Exit(0);
        }

        static void Write(object o)
        {
            var text = Json.Serialize(o);
            lock (OutLock) Out.WriteLine(text);
        }

        static void Handle(string line)
        {
            object id = null;
            try
            {
                var req = Json.DeserializeObject(line) as Dictionary<string, object>;
                if (req == null) return;
                if (req.ContainsKey("id")) id = req["id"];
                var method = req.ContainsKey("method") ? req["method"] as string : null;
                var raw = req.ContainsKey("args") ? req["args"] as Dictionary<string, object> : null;
                var result = Dispatch(method ?? "", new Args(raw ?? new Dictionary<string, object>()));
                Write(new Dictionary<string, object> { { "id", id }, { "result", result } });
            }
            catch (Exception ex)
            {
                var e = ex;
                while ((e is TargetInvocationException || e is AggregateException) && e.InnerException != null) e = e.InnerException;
                Write(new Dictionary<string, object> { { "id", id }, { "error", e.Message } });
            }
        }

        static object Dispatch(string method, Args a)
        {
            switch (method)
            {
                case "ping": return "pong";
                case "media.snapshot": return Media.Snapshot();
                case "media.sessions": return Media.Sessions();
                case "media.action": return Media.Action(a.Str("action"), a.Long("ms"));
                case "media.control": return Media.Control(a.Str("id"), a.Str("op"), a.Long("value") ?? 0);
                case "media.art": return Media.Art();
                case "media.artdebug": return Media.ArtDebug();
                case "audio.snapshot": return CoreAudio.Master();
                case "audio.set": return CoreAudio.SetMaster(a.Int("level"), a.Str("op"));
                case "audio.mixer": return CoreAudio.Mixer();
                case "audio.device": return CoreAudio.SetDevice(a.Str("id"), a.Int("volume"), a.Bool("muted"), a.Int("channel"));
                case "audio.session": return CoreAudio.SetSession(a.Str("id"), a.Int("volume"), a.Bool("muted"));
                case "audio.setDefault": return CoreAudio.SetDefault(a.Str("id"), a.Int("role"));
                case "keys.send": Keys.SendKeys(a.Str("combo") ?? ""); return true;
                case "keys.type": Keys.TypeText(a.Str("text") ?? ""); return true;
                case "privacy.snapshot": return Privacy.Snapshot();
                case "display.list": return Display.Monitors();
                case "display.brightness": return Display.Brightness(a.Str("id"), a.Int("value") ?? -1);
                case "display.profile": return Display.Profile(a.Str("id"), a.Int("width") ?? 0, a.Int("height") ?? 0, a.Int("hz") ?? 0, a.Int("x"), a.Int("y"));
                case "display.off": return Display.Off();
                case "window.running": return Windows.Running(a.List("names"));
                case "window.focus": return Windows.Focus(a.Str("process"));
                case "window.layout": return Windows.Layout(a.Str("process"), a.Str("layout"));
                case "desktop.switch": Keys.SendKeys((a.Int("dir") ?? 1) < 0 ? "win+ctrl+left" : "win+ctrl+right"); return true;
                case "power.sleep": return Windows.Sleep();
                case "shell.start": return Windows.Start(a.Str("file"), a.Str("args"), a.Str("cwd"));
                case "midi.ports": return Midi.Ports();
                case "midi.send": return Midi.Send(a.Int("port") ?? -1, a.Str("message") ?? "", a.Int("value") ?? 0);
                case "sound.play": return Sound.Play(a.Str("id"), a.Str("target"), a.Int("volume") ?? 100);
                case "sound.stop": Sound.Stop(a.Str("id")); return true;
                case "sound.state": return Sound.Playing();
                case "listen.start": return Listen.Start();
                case "listen.read": return Listen.Read(a.Str("id"));
                case "listen.stop": Listen.Stop(a.Str("id")); return true;
                case "battery.list": return Batteries.List();
                case "input.monitors": return RemoteInput.Monitors();
                case "input.move": return RemoteInput.Move(a.Int("m") ?? 0, a.Dbl("x"), a.Dbl("y"));
                case "input.rel": return RemoteInput.Rel(a.Int("dx") ?? 0, a.Int("dy") ?? 0);
                case "input.button": return RemoteInput.Button(a.Int("b") ?? 0, a.Bool("down") ?? false);
                case "input.wheel": return RemoteInput.Wheel(a.Int("dy") ?? 0, a.Int("dx") ?? 0);
                case "input.key": return RemoteInput.Key(a.Int("scan") ?? 0, a.Bool("ext") ?? false, a.Int("vk") ?? 0, a.Bool("down") ?? false);
                case "input.text": return RemoteInput.Text(a.Str("s") ?? "");
                case "input.releaseAll": return RemoteInput.ReleaseAll();
            }
            throw new ArgumentException("unknown helper method: " + method);
        }
    }

    internal sealed class Args
    {
        readonly Dictionary<string, object> _d;
        public Args(Dictionary<string, object> d) { _d = d; }
        object Get(string k) { object v; return _d.TryGetValue(k, out v) ? v : null; }
        public string Str(string k) { var v = Get(k); return v == null ? null : Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture); }
        public long? Long(string k)
        {
            var v = Get(k);
            if (v == null) return null;
            if (v is string) { long n; return long.TryParse((string)v, out n) ? (long?)n : null; }
            try { return Convert.ToInt64(v, System.Globalization.CultureInfo.InvariantCulture); } catch { return null; }
        }
        public double? Dbl(string k)
        {
            var v = Get(k);
            if (v == null) return null;
            try { return Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture); } catch { return null; }
        }
        public int? Int(string k) { var v = Long(k); return v == null ? null : (int?)Math.Max(int.MinValue, Math.Min(int.MaxValue, v.Value)); }
        public bool? Bool(string k)
        {
            var v = Get(k);
            if (v is bool) return (bool)v;
            if (v is string) { var s = ((string)v).ToLowerInvariant(); if (s == "true" || s == "1") return true; if (s == "false" || s == "0") return false; }
            return null;
        }
        public List<string> List(string k)
        {
            var v = Get(k) as IEnumerable;
            var list = new List<string>();
            if (v == null || v is string) return list;
            foreach (var x in v) if (x != null) list.Add(x.ToString());
            return list;
        }
    }

    // ------------------------------------------------------------------ WinRT through reflection
    internal static class WinRT
    {
        static MethodInfo _asTaskOp, _asStream;
        static readonly object Gate = new object();

        public static Type RtType(string name, string winmd)
        {
            return System.Type.GetType(name + ", " + winmd + ", ContentType=WindowsRuntime", true);
        }

        static void Init()
        {
            lock (Gate)
            {
                if (_asTaskOp != null) return;
                var asm = Assembly.Load("System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089");
                foreach (var m in asm.GetType("System.WindowsRuntimeSystemExtensions").GetMethods())
                {
                    var ps = m.GetParameters();
                    if (m.Name == "AsTask" && ps.Length == 1 && m.IsGenericMethodDefinition && ps[0].ParameterType.Name == "IAsyncOperation`1") _asTaskOp = m;
                }
                foreach (var m in asm.GetType("System.IO.WindowsRuntimeStreamExtensions").GetMethods())
                    if (m.Name == "AsStreamForRead" && m.GetParameters().Length == 1) _asStream = m;
                if (_asTaskOp == null) throw new InvalidOperationException("WinRT async support is missing");
            }
        }

        static MethodInfo Find(Type t, string name, int args)
        {
            foreach (var m in t.GetMethods()) if (m.Name == name && m.GetParameters().Length == args) return m;
            foreach (var i in t.GetInterfaces()) foreach (var m in i.GetMethods()) if (m.Name == name && m.GetParameters().Length == args) return m;
            throw new MissingMethodException(t.Name, name);
        }

        public static object Get(object o, string prop)
        {
            if (o == null) return null;
            var p = o.GetType().GetProperty(prop);
            if (p == null) foreach (var i in o.GetType().GetInterfaces()) { p = i.GetProperty(prop); if (p != null) break; }
            if (p == null) throw new MissingMemberException(o.GetType().Name, prop);
            return p.GetValue(o, null);
        }

        public static object Call(object o, string name, params object[] args)
        {
            return Find(o.GetType(), name, args.Length).Invoke(o, args);
        }

        /// <summary>Calls an IAsyncOperation-returning method and waits for its result (bounded).</summary>
        public static object Await(object target, Type staticType, string name, int timeoutMs, params object[] args)
        {
            Init();
            var m = Find(target != null ? target.GetType() : staticType, name, args.Length);
            var ps = m.GetParameters();
            for (var i = 0; i < args.Length; i++)
                if (args[i] != null && ps[i].ParameterType.IsEnum) args[i] = Enum.ToObject(ps[i].ParameterType, args[i]);
            var op = m.Invoke(target, args);
            var resultType = m.ReturnType.GetGenericArguments()[0];
            var task = (Task)_asTaskOp.MakeGenericMethod(resultType).Invoke(null, new[] { op });
            if (!task.Wait(timeoutMs)) throw new TimeoutException("Windows did not answer in time");
            return task.GetType().GetProperty("Result").GetValue(task, null);
        }

        public static Stream AsStream(object winrtStream)
        {
            Init();
            return (Stream)_asStream.Invoke(null, new[] { winrtStream });
        }
    }

    // ------------------------------------------------------------------ media (MediaMonitor.cs, ControlDeck.Native.cs)
    // Apple Music for Windows tells Windows it cannot seek, and its progress slider ignores values set from outside (UI
    // Automation: AutomationId "LCDScrubber") - it only reacts to a real click. So a seek is a click on that slider, done
    // carefully: only while you are not typing or moving the mouse, only after Apple Music is really in front, and only if
    // the pixel to click belongs to Apple Music. Your cursor and your previous window are put back afterwards.
    internal static class AppUi
    {
        static long _checkedAt; static bool _has;
        [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize, dwTime; }
        [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
        [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
        [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
        [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int index, int value);
        [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
        [DllImport("user32.dll")] static extern bool RedrawWindow(IntPtr h, IntPtr rect, IntPtr rgn, uint flags);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
        [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

        static IntPtr MainWindow()
        {
            foreach (var p in Process.GetProcessesByName("AppleMusic")) { try { if (p.MainWindowHandle != IntPtr.Zero) return p.MainWindowHandle; } catch { } }
            return IntPtr.Zero;
        }

        // While the click happens the window is made see-through (1/255), so it never shows on the display; it still takes the click.
        static int MakeInvisible(IntPtr h)
        {
            var ex = GetWindowLong(h, -20);
            if ((ex & 0x80000) == 0) SetWindowLong(h, -20, ex | 0x80000);
            return SetLayeredWindowAttributes(h, 0, 1, 2) ? ex : -1; // the original style, or -1 if it did not work
        }
        static void Restore(IntPtr h, int originalEx)
        {
            SetLayeredWindowAttributes(h, 0, 255, 2);
            if (originalEx != -1) SetWindowLong(h, -20, originalEx);
            RedrawWindow(h, IntPtr.Zero, IntPtr.Zero, 0x0001 | 0x0004 | 0x0080 | 0x0100); // invalidate, repaint now, all children
        }

        // True when Apple Music's slider is already on screen with nothing over it: then no window needs to move at all.
        static bool SliderClickableInPlace()
        {
            try
            {
                var slider = Slider();
                if (slider == null) return false;
                var r = slider.Current.BoundingRectangle;
                if (r.IsEmpty || r.Width < 50) return false;
                var pt = new POINT { X = (int)(r.X + r.Width / 2), Y = (int)(r.Y + r.Height / 2) };
                var hit = WindowFromPoint(pt);
                return hit != IntPtr.Zero && IsAppleMusic(GetAncestor(hit, 2));
            }
            catch { return false; }
        }

        // The name of any button, link or tab of Apple Music that occupies this screen pixel, or null when there is none. The click
        // must only ever land on the progress bar, never on Next, Previous, Play or anything else near it. (Windows automation's own
        // "what is under this pixel" cannot be used: it sees through the nearly invisible window.)
        static string ControlAt(AutomationElement slider, int x, int y)
        {
            try
            {
                var top = slider;
                for (var up = TreeWalker.ControlViewWalker.GetParent(top); up != null && up != AutomationElement.RootElement; up = TreeWalker.ControlViewWalker.GetParent(top)) top = up;
                var kinds = new Condition[] {
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.SplitButton),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.CheckBox),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton) };
                foreach (AutomationElement e in top.FindAll(TreeScope.Descendants, new OrCondition(kinds)))
                {
                    var r = e.Current.BoundingRectangle;
                    if (!r.IsEmpty && x >= r.Left && x <= r.Right && y >= r.Top && y <= r.Bottom)
                        return e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "") + " '" + e.Current.Name + "' id='" + e.Current.AutomationId + "'";
                }
            }
            catch (Exception ex) { return "could not check (" + ex.Message + ")"; }
            return null;
        }

        // A window that was just restored or brought forward still moves for a moment; the click must not use a rectangle read mid-way.
        static System.Windows.Rect StableRect()
        {
            var last = System.Windows.Rect.Empty; var same = 0;
            for (var i = 0; i < 25; i++)
            {
                var s = Slider();
                var r = s == null ? System.Windows.Rect.Empty : s.Current.BoundingRectangle;
                // a minimized window reports a slider thousands of pixels off screen: that is not a position to click
                var v = System.Windows.Forms.SystemInformation.VirtualScreen;
                var onScreen = !r.IsEmpty && r.X + r.Width / 2 >= v.Left && r.X + r.Width / 2 < v.Right && r.Y + r.Height / 2 >= v.Top && r.Y + r.Height / 2 < v.Bottom;
                if (onScreen && r == last) { if (++same >= 2) return r; } else { same = 0; last = onScreen ? r : System.Windows.Rect.Empty; }
                Thread.Sleep(80);
            }
            return System.Windows.Rect.Empty;
        }

        static AutomationElement Slider()
        {
            foreach (var p in Process.GetProcessesByName("AppleMusic"))
            {
                AutomationElementCollection windows;
                try { windows = AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, p.Id)); }
                catch { continue; }
                foreach (AutomationElement w in windows)
                {
                    try
                    {
                        var slider = w.FindFirst(TreeScope.Descendants, new AndCondition(
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Slider),
                            new PropertyCondition(AutomationElement.AutomationIdProperty, "LCDScrubber")));
                        if (slider != null && !slider.Current.IsOffscreen) return slider;
                    }
                    catch { }
                }
            }
            return null;
        }

        /// <summary>True when Apple Music is running with its progress slider on screen (looked at most every 10 s).</summary>
        public static bool AppleScrubberAvailable()
        {
            var now = Environment.TickCount;
            if (_checkedAt != 0 && now - _checkedAt < 10000) return _has;
            _checkedAt = now;
            try { _has = Slider() != null; } catch { _has = false; }
            return _has;
        }

        static long IdleMs()
        {
            var li = new LASTINPUTINFO(); li.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
            return GetLastInputInfo(ref li) ? (uint)Environment.TickCount - li.dwTime : 0;
        }

        static bool IsAppleMusic(IntPtr hwnd)
        {
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            try { return Process.GetProcessById((int)pid).ProcessName.Equals("AppleMusic", StringComparison.OrdinalIgnoreCase); } catch { return false; }
        }

        /// <summary>Moves Apple Music to ms of a track durMs long by clicking its progress slider. False if it was not safe to.</summary>
        public static object SeekAppleMusic(long ms, long durMs)
        {
            if (durMs <= 0) return "no duration";
            var oldCtx = SetThreadDpiAwarenessContext(new IntPtr(-4)); // physical pixels, like the slider's rectangle
            var prevWindow = GetForegroundWindow();
            POINT prevCursor; GetCursorPos(out prevCursor);
            var moved = false;
            var hidden = IntPtr.Zero; var hiddenEx = -1; var minimizedBefore = IntPtr.Zero; var aboveBefore = IntPtr.Zero; var zWindow = IntPtr.Zero;
            try
            {
                // never jump in while you are using the PC: wait for a quiet moment (up to 3 s), else give up
                for (var waited = 0; IdleMs() < 1200; waited += 150) { if (waited > 3000) return "you were using the PC"; Thread.Sleep(150); }
                if (Slider() == null) return "no slider";
                if (!IsAppleMusic(GetForegroundWindow()) && !SliderClickableInPlace())
                {
                    // Apple Music is behind something: bring it forward, but invisibly
                    var am = MainWindow();
                    if (am == IntPtr.Zero) return "no Apple Music window";
                    aboveBefore = GetWindow(am, 3); // GW_HWNDPREV: the window directly above it (none if it was on top)
                    zWindow = am;
                    hiddenEx = MakeInvisible(am); if (hiddenEx != -1) hidden = am;
                    // only a minimized window is restored: a maximized one must stay maximized (SW_RESTORE would shrink it)
                    if (IsIconic(am)) { minimizedBefore = am; ShowWindow(am, 9); }
                    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); // an Alt tap lets us take the foreground
                    SetForegroundWindow(am);
                    for (var i = 0; i < 12 && !IsAppleMusic(GetForegroundWindow()); i++) Thread.Sleep(60);
                    if (!IsAppleMusic(GetForegroundWindow())) return "could not bring Apple Music forward";
                    Thread.Sleep(120); // let it lay itself out
                }
                var slider = Slider();
                if (slider == null) return "slider vanished";
                var r = StableRect();
                if (r.IsEmpty || r.Width < 50) return "slider rectangle " + r;
                // The slider's own length (in seconds) is the truth for what is on screen: Windows can still report the previous
                // track's length for a moment after a track change.
                var lenSec = durMs / 1000.0;
                try { object pat; if (slider.TryGetCurrentPattern(RangeValuePattern.Pattern, out pat)) { var mx = ((RangeValuePattern)pat).Current.Maximum; if (mx > 1) lenSec = mx; } } catch { }
                // never click the very end of the bar: that ends the track and starts the next one
                var frac = Math.Max(0.0, Math.Min(0.985, (ms / 1000.0) / lenSec));
                var pt = new POINT { X = (int)(r.X + 2 + (r.Width - 4) * frac), Y = (int)(r.Y + r.Height / 2) };
                // Apple Music may still be settling in front: look a few times before giving up
                var hit = WindowFromPoint(pt);
                for (var tries = 0; tries < 6 && (hit == IntPtr.Zero || !IsAppleMusic(GetAncestor(hit, 2))); tries++) { Thread.Sleep(80); hit = WindowFromPoint(pt); }
                if (hit == IntPtr.Zero || !IsAppleMusic(GetAncestor(hit, 2))) return "something else is at " + pt.X + "," + pt.Y; // something else is on top there: do not click
                var blocker = ControlAt(slider, pt.X, pt.Y);
                if (blocker != null) return "a control is in the way at " + pt.X + "," + pt.Y + ": " + blocker; // a button or link: do not click
                SetCursorPos(pt.X, pt.Y); moved = true;
                Thread.Sleep(30);
                RemoteInput.Button(0, true); Thread.Sleep(35); RemoteInput.Button(0, false);
                return "clicked at " + pt.X + "," + pt.Y + " (slider " + r + ")";
            }
            catch (Exception e) { return "error: " + e.Message; }
            finally
            {
                if (moved) SetCursorPos(prevCursor.X, prevCursor.Y);
                if (prevWindow != IntPtr.Zero && !IsAppleMusic(prevWindow)) { Thread.Sleep(60); SetForegroundWindow(prevWindow); }
                if (zWindow != IntPtr.Zero)
                {
                    // Back where it was in the window stack. Without this, Apple Music stays on top of the desktop (nothing
                    // sits above the desktop to push it back). It is still see-through here, so none of this shows.
                    if (minimizedBefore != IntPtr.Zero) ShowWindow(minimizedBefore, 6);
                    else if (aboveBefore != IntPtr.Zero && IsWindow(aboveBefore)) SetWindowPos(zWindow, aboveBefore, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); // NOSIZE|NOMOVE|NOACTIVATE: directly behind the window that was above it
                }
                if (hidden != IntPtr.Zero) { Thread.Sleep(60); Restore(hidden, hiddenEx); }
                if (oldCtx != IntPtr.Zero) SetThreadDpiAwarenessContext(oldCtx);
            }
        }
    }

    internal static class Media
    {
        static readonly object Gate = new object();
        static object _mgr;
        static Type _mgrType;
        // album art (MediaArtworkCache.cs): re-read while a new track's thumbnail settles, then every 30 s
        static string _artKey;
        static byte[] _art;
        static byte[] _prevArt; // the previous track's cover: a player may still hand it out for a moment after the track changes
        static string _artMime;
        static int _artId;
        static long _artStarted, _artRead;

        static object Manager()
        {
            if (_mgr != null) return _mgr;
            _mgrType = WinRT.RtType("Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager", "Windows.Media.Control");
            _mgr = WinRT.Await(null, _mgrType, "RequestAsync", 5000);
            return _mgr;
        }

        static long Now() { return Environment.TickCount & int.MaxValue; }

        static IEnumerable<object> AllSessions(object mgr)
        {
            var list = WinRT.Call(mgr, "GetSessions") as IEnumerable;
            if (list == null) yield break;
            foreach (var s in list) yield return s;
        }

        static string FriendlyApp(string id)
        {
            var l = (id ?? "").ToLowerInvariant();
            if (l.Contains("spotify")) return "Spotify";
            if (l.Contains("applemusic")) return "Apple Music";
            if (l.Contains("itunes")) return "iTunes";
            if (l.Contains("chrome")) return "Chrome";
            if (l.Contains("firefox") || l.Contains("308046b0af4a39cb")) return "Firefox";
            if (l.Contains("msedge")) return "Edge";
            if (l.Contains("zune") || l.Contains("media")) return "Media Player";
            if (l.Contains("vlc")) return "VLC";
            try { return Path.GetFileNameWithoutExtension((id ?? "").Split('!')[0]); } catch { return id ?? ""; }
        }

        static bool IsPlaying(object info) { return Convert.ToString(WinRT.Get(info, "PlaybackStatus")) == "Playing"; }

        static void Timeline(object session, bool playing, out long pos, out long dur)
        {
            var tl = WinRT.Call(session, "GetTimelineProperties");
            var start = (TimeSpan)WinRT.Get(tl, "StartTime");
            var end = (TimeSpan)WinRT.Get(tl, "EndTime");
            var position = (TimeSpan)WinRT.Get(tl, "Position");
            var updated = (DateTimeOffset)WinRT.Get(tl, "LastUpdatedTime");
            var p = position - start;
            if (playing && updated.Year > 2000) p += DateTimeOffset.Now - updated;
            var d = end - start;
            if (d > TimeSpan.Zero && p > d) p = d;
            if (p < TimeSpan.Zero) p = TimeSpan.Zero;
            pos = (long)p.TotalMilliseconds;
            dur = (long)Math.Max(0, d.TotalMilliseconds);
        }

        /// <summary>The current session in MediaMonitor's MediaSnapshot shape, or null.</summary>
        public static object Snapshot()
        {
            lock (Gate)
            {
                var s = WinRT.Call(Manager(), "GetCurrentSession");
                if (s == null) { _artKey = null; _art = null; return null; }
                var props = WinRT.Await(s, null, "TryGetMediaPropertiesAsync", 4000);
                var info = WinRT.Call(s, "GetPlaybackInfo");
                var playing = IsPlaying(info);
                long pos, dur;
                Timeline(s, playing, out pos, out dur);
                var app = (string)WinRT.Get(s, "SourceAppUserModelId");
                var title = (string)WinRT.Get(props, "Title") ?? "";
                var artist = (string)WinRT.Get(props, "Artist") ?? "";
                UpdateArt(app + "|" + title + "|" + artist, WinRT.Get(props, "Thumbnail"), app, pos);
                var controls = WinRT.Get(info, "Controls");
                return new Dictionary<string, object>
                {
                    { "app", FriendlyApp(app) }, { "title", title }, { "artist", artist }, { "album", (string)WinRT.Get(props, "AlbumTitle") ?? "" },
                    { "playing", playing }, { "posMs", pos }, { "durMs", dur }, { "artId", _art == null ? 0 : _artId },
                    { "canSeek", (bool)WinRT.Get(controls, "IsPlaybackPositionEnabled") || (app != null && app.IndexOf("AppleMusic", StringComparison.OrdinalIgnoreCase) >= 0 && AppUi.AppleScrubberAvailable()) },
                };
            }
        }

        static void UpdateArt(string key, object thumb, string app, long pos)
        {
            var now = Now();
            if (key != _artKey) { _artKey = key; if (_art != null) _prevArt = _art; _art = null; _artStarted = now; _artRead = 0; }
            var interval = now - _artStarted <= 8000 ? 1000 : now - _artStarted <= 40000 ? 5000 : 30000;
            if (thumb == null) return;
            if (_artRead != 0 && now - _artRead < interval) return;
            _artRead = now;
            try
            {
                var stream = WinRT.Await(thumb, null, "OpenReadAsync", 3000);
                // Some players (Apple Music, Spotify) report a stream Size of 0 although the picture can be read, so the size
                // is only a limit, never a reason to skip: read up to 8 MB and see what comes.
                // The size and type are optional: some players' streams don't expose them to reflection at all.
                ulong size = 0;
                try { size = Convert.ToUInt64(WinRT.Get(stream, "Size")); } catch { }
                if (size > 8 * 1024 * 1024) return;
                string mime = null;
                try { mime = WinRT.Get(stream, "ContentType") as string; } catch { }
                byte[] bytes;
                using (var net = WinRT.AsStream(stream))
                using (var ms = new MemoryStream())
                {
                    var buf = new byte[65536];
                    int n;
                    while (ms.Length < 8 * 1024 * 1024 && (n = net.Read(buf, 0, buf.Length)) > 0) ms.Write(buf, 0, n);
                    bytes = ms.ToArray();
                }
                try { ((IDisposable)stream).Dispose(); } catch { }
                if (bytes.Length == 0) return;
                if (_prevArt != null && now - _artStarted < 3000 && _prevArt.SequenceEqual(bytes)) return; // still the old cover (or the same album): look again in a second
                if (string.IsNullOrEmpty(mime)) mime = bytes.Length > 2 && bytes[0] == 0xFF && bytes[1] == 0xD8 ? "image/jpeg" : bytes.Length > 3 && bytes[0] == 0x47 && bytes[1] == 0x49 ? "image/gif" : "image/png"; // sniffed
                if (_art == null || !_art.SequenceEqual(bytes)) { _art = bytes; _artMime = mime; _artId++; }
            }
            catch { /* a thumbnail that is still settling: try again on the next read */ }
        }

        /// <summary>What the player's thumbnail looks like (for diagnosing a missing cover): null?, size, bytes actually read, or the error.</summary>
        public static object ArtDebug()
        {
            lock (Gate)
            {
                var d = new Dictionary<string, object>();
                try
                {
                    var s = WinRT.Call(Manager(), "GetCurrentSession");
                    if (s == null) { d["error"] = "no session"; return d; }
                    var props = WinRT.Await(s, null, "TryGetMediaPropertiesAsync", 4000);
                    var thumb = WinRT.Get(props, "Thumbnail");
                    d["thumbnail"] = thumb == null ? "null" : thumb.GetType().Name;
                    if (thumb == null) return d;
                    var stream = WinRT.Await(thumb, null, "OpenReadAsync", 3000);
                    d["streamType"] = stream == null ? "null" : stream.GetType().Name;
                    if (stream == null) return d;
                    try { d["size"] = Convert.ToUInt64(WinRT.Get(stream, "Size")).ToString(); } catch (Exception e) { d["sizeError"] = e.Message; }
                    try { d["contentType"] = WinRT.Get(stream, "ContentType") as string; } catch (Exception e) { d["typeError"] = e.Message; }
                    using (var net = WinRT.AsStream(stream))
                    using (var ms = new MemoryStream())
                    {
                        var buf = new byte[65536]; int n;
                        while (ms.Length < 8 * 1024 * 1024 && (n = net.Read(buf, 0, buf.Length)) > 0) ms.Write(buf, 0, n);
                        d["bytesRead"] = ms.Length;
                    }
                }
                catch (Exception e) { d["error"] = e.GetType().Name + ": " + e.Message; }
                return d;
            }
        }

        public static object Art()
        {
            lock (Gate)
            {
                if (_art == null) return null;
                return new Dictionary<string, object> { { "mime", _artMime }, { "base64", Convert.ToBase64String(_art) }, { "id", _artId } };
            }
        }

        /// <summary>Every media session as ControlDeck's DeckMedia list, the current one first.</summary>
        public static object Sessions()
        {
            lock (Gate)
            {
                var mgr = Manager();
                var current = WinRT.Call(mgr, "GetCurrentSession");
                var currentId = current == null ? null : (string)WinRT.Get(current, "SourceAppUserModelId");
                var list = new List<Dictionary<string, object>>();
                foreach (var s in AllSessions(mgr))
                {
                    var id = (string)WinRT.Get(s, "SourceAppUserModelId");
                    object props = null;
                    try { props = WinRT.Await(s, null, "TryGetMediaPropertiesAsync", 3000); } catch { }
                    var info = WinRT.Call(s, "GetPlaybackInfo");
                    var playing = IsPlaying(info);
                    long pos, dur;
                    Timeline(s, playing, out pos, out dur);
                    var controls = WinRT.Get(info, "Controls");
                    var shuffle = WinRT.Get(info, "IsShuffleActive");
                    var repeat = WinRT.Get(info, "AutoRepeatMode");
                    var name = id ?? "";
                    if (name.IndexOf("Spotify", StringComparison.OrdinalIgnoreCase) >= 0) name = "Spotify";
                    else if (name.IndexOf("AppleMusic", StringComparison.OrdinalIgnoreCase) >= 0) name = "Apple Music";
                    else if (name.IndexOf("iTunes", StringComparison.OrdinalIgnoreCase) >= 0) name = "iTunes";
                    else if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) name = Path.GetFileNameWithoutExtension(name);
                    var item = new Dictionary<string, object>
                    {
                        { "id", id }, { "name", name }, { "title", props == null ? "" : ((string)WinRT.Get(props, "Title") ?? "") },
                        { "playing", playing }, { "position", pos }, { "duration", dur },
                        { "canSeek", (bool)WinRT.Get(controls, "IsPlaybackPositionEnabled") },
                        { "canShuffle", (bool)WinRT.Get(controls, "IsShuffleEnabled") }, { "canRepeat", (bool)WinRT.Get(controls, "IsRepeatEnabled") },
                        { "shuffle", shuffle is bool && (bool)shuffle }, { "repeat", repeat == null ? "None" : repeat.ToString() },
                    };
                    if (id == currentId) list.Insert(0, item); else list.Add(item);
                }
                return list;
            }
        }

        /// <summary>The core worker's transport on the current session: play, pause, toggle, next, prev, seek.</summary>
        public static object Action(string action, long? ms)
        {
            lock (Gate)
            {
                var s = WinRT.Call(Manager(), "GetCurrentSession");
                if (s == null)
                {
                    // No session: the media key instead (wakes Spotify up, for example).
                    if (action == "toggle" || action == "play" || action == "playpause") { Keys.Tap(0xB3); return true; }
                    return false;
                }
                switch (action)
                {
                    case "play": return WinRT.Await(s, null, "TryPlayAsync", 4000);
                    case "pause": return WinRT.Await(s, null, "TryPauseAsync", 4000);
                    case "toggle": case "playpause": return WinRT.Await(s, null, "TryTogglePlayPauseAsync", 4000);
                    case "next": return WinRT.Await(s, null, "TrySkipNextAsync", 4000);
                    case "prev": return WinRT.Await(s, null, "TrySkipPreviousAsync", 4000);
                    case "seek":
                        if (ms == null || ms < 0) return false;
                        var tline = WinRT.Call(s, "GetTimelineProperties");
                        var start = (TimeSpan)WinRT.Get(tline, "StartTime");
                        // Apple Music says "ok" to a seek request and then ignores it, so it gets the slider click instead
                        var sApp = (string)WinRT.Get(s, "SourceAppUserModelId");
                        if (sApp != null && sApp.IndexOf("AppleMusic", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            var dur = (long)((TimeSpan)WinRT.Get(tline, "EndTime") - start).TotalMilliseconds;
                            return AppUi.SeekAppleMusic(ms.Value, dur);
                        }
                        return WinRT.Await(s, null, "TryChangePlaybackPositionAsync", 4000, start.Ticks + TimeSpan.FromMilliseconds(ms.Value).Ticks);
                }
                return false;
            }
        }

        /// <summary>The Control Deck's transport on a chosen session (ControlDeck.Native.cs MediaActionWithState).</summary>
        public static object Control(string id, string op, long value)
        {
            lock (Gate)
            {
                var mgr = Manager();
                object s = null;
                var cur = WinRT.Call(mgr, "GetCurrentSession");
                if (cur != null && (string)WinRT.Get(cur, "SourceAppUserModelId") == id) s = cur;
                if (s == null) foreach (var x in AllSessions(mgr)) if ((string)WinRT.Get(x, "SourceAppUserModelId") == id) { s = x; break; }
                if (s == null) return new Dictionary<string, object> { { "ok", false }, { "wasPlaying", false } };
                var info = WinRT.Call(s, "GetPlaybackInfo");
                var controls = WinRT.Get(info, "Controls");
                var wasPlaying = IsPlaying(info);
                object ok = false;
                switch (op)
                {
                    case "playpause": ok = WinRT.Await(s, null, "TryTogglePlayPauseAsync", 4000); break;
                    case "next": ok = WinRT.Await(s, null, "TrySkipNextAsync", 4000); break;
                    case "prev": ok = WinRT.Await(s, null, "TrySkipPreviousAsync", 4000); break;
                    case "pause": ok = WinRT.Await(s, null, "TryPauseAsync", 4000); break;
                    case "seek":
                        var tl = WinRT.Call(s, "GetTimelineProperties");
                        var start = (TimeSpan)WinRT.Get(tl, "StartTime");
                        var end = (TimeSpan)WinRT.Get(tl, "EndTime");
                        if ((bool)WinRT.Get(controls, "IsPlaybackPositionEnabled") && value >= 0 && value <= (end - start).TotalMilliseconds)
                            ok = WinRT.Await(s, null, "TryChangePlaybackPositionAsync", 4000, start.Ticks + TimeSpan.FromMilliseconds(value).Ticks);
                        break;
                    case "shuffle":
                        if ((bool)WinRT.Get(controls, "IsShuffleEnabled")) ok = WinRT.Await(s, null, "TryChangeShuffleActiveAsync", 4000, value != 0);
                        break;
                    case "repeat":
                        if ((bool)WinRT.Get(controls, "IsRepeatEnabled") && value >= 0 && value <= 2) ok = WinRT.Await(s, null, "TryChangeAutoRepeatModeAsync", 4000, (int)value);
                        break;
                }
                return new Dictionary<string, object> { { "ok", ok is bool && (bool)ok }, { "wasPlaying", wasPlaying } };
            }
        }
    }

    // ------------------------------------------------------------------ Core Audio (AudioControl.cs, ControlDeck.Native.cs)
    [StructLayout(LayoutKind.Sequential)]
    internal struct PropKey { public Guid fmtid; public int pid; }
    [StructLayout(LayoutKind.Sequential)]
    internal struct PropVariant { public ushort vt; public ushort r1, r2, r3; public IntPtr p; public IntPtr p2; }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] internal class MMDeviceEnumeratorCom { }
    [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] internal class PolicyConfigCom { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int Item(int index, out IMMDevice device);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore store);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out int state);
    }
    [ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPropertyStore
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetAt(int index, out PropKey key);
        [PreserveSig] int GetValue(ref PropKey key, out PropVariant value);
    }
    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int GetChannelCount(out int count);
        [PreserveSig] int SetMasterVolumeLevel(float levelDb, ref Guid ctx);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
        [PreserveSig] int GetMasterVolumeLevel(out float levelDb);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(int channel, float levelDb, ref Guid ctx);
        [PreserveSig] int SetChannelVolumeLevelScalar(int channel, float level, ref Guid ctx);
        [PreserveSig] int GetChannelVolumeLevel(int channel, out float levelDb);
        [PreserveSig] int GetChannelVolumeLevelScalar(int channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioMeterInformation
    {
        [PreserveSig] int GetPeakValue(out float peak);
    }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr guid, int flags, out IntPtr control);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr guid, int flags, out IntPtr volume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
    }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
    }
    [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid ctx);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid ctx);
        [PreserveSig] int GetGroupingParam(out Guid param);
        [PreserveSig] int SetGroupingParam(ref Guid param, ref Guid ctx);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr client);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr client);
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetProcessId(out int pid);
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
    [ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPolicyConfig
    {
        void GetMixFormat(); void GetDeviceFormat(); void ResetDeviceFormat(); void SetDeviceFormat();
        void GetProcessingPeriod(); void SetProcessingPeriod(); void GetShareMode(); void SetShareMode();
        void GetPropertyValue(); void SetPropertyValue();
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
    }
    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
        [PreserveSig] int GetBufferSize(out int frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out int frames);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }
    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr data, out int frames, out int flags, out long devicePosition, out long qpcPosition);
        [PreserveSig] int ReleaseBuffer(int frames);
        [PreserveSig] int GetNextPacketSize(out int frames);
    }

    internal static class CoreAudio
    {
        static readonly object Gate = new object();
        static Guid _ctx = Guid.Empty;
        static readonly Dictionary<int, string> ProcessNames = new Dictionary<int, string>();
        const int Render = 0, Capture = 1, Active = 1, ClsctxAll = 23;

        [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant pv);

        internal static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }
        internal static void Release(object o) { if (o != null && Marshal.IsComObject(o)) try { Marshal.ReleaseComObject(o); } catch { } }

        internal static IMMDeviceEnumerator Enumerator() { return (IMMDeviceEnumerator)new MMDeviceEnumeratorCom(); }

        internal static T Activate<T>(IMMDevice d)
        {
            var iid = typeof(T).GUID;
            object o;
            Check(d.Activate(ref iid, ClsctxAll, IntPtr.Zero, out o));
            return (T)o;
        }

        static string Id(IMMDevice d) { string id; Check(d.GetId(out id)); return id; }

        static string FriendlyName(IMMDevice d)
        {
            IPropertyStore store = null;
            try
            {
                Check(d.OpenPropertyStore(0, out store));
                var key = new PropKey { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
                PropVariant v;
                Check(store.GetValue(ref key, out v));
                try { return v.vt == 31 ? Marshal.PtrToStringUni(v.p) : "Audio device"; }
                finally { PropVariantClear(ref v); }
            }
            catch { return "Audio device"; }
            finally { Release(store); }
        }

        static int Pct(float v) { return (int)Math.Round(v * 100); }

        /// <summary>The default playback device's master level: AudioControl.cs AudioSnapshot.</summary>
        public static object Master()
        {
            lock (Gate)
            {
                var en = Enumerator();
                IMMDevice dev = null;
                IAudioEndpointVolume ep = null;
                try
                {
                    Check(en.GetDefaultAudioEndpoint(Render, 1, out dev));
                    ep = Activate<IAudioEndpointVolume>(dev);
                    float v; bool m;
                    Check(ep.GetMasterVolumeLevelScalar(out v));
                    Check(ep.GetMute(out m));
                    return new Dictionary<string, object> { { "volume", Pct(v) }, { "muted", m }, { "canControl", true } };
                }
                finally { Release(ep); Release(dev); Release(en); }
            }
        }

        public static object SetMaster(int? level, string op)
        {
            lock (Gate)
            {
                var en = Enumerator();
                IMMDevice dev = null;
                IAudioEndpointVolume ep = null;
                try
                {
                    Check(en.GetDefaultAudioEndpoint(Render, 1, out dev));
                    ep = Activate<IAudioEndpointVolume>(dev);
                    float v; bool m;
                    Check(ep.GetMasterVolumeLevelScalar(out v));
                    Check(ep.GetMute(out m));
                    int? target = null;
                    switch (op ?? "")
                    {
                        case "mute": Check(ep.SetMute(true, ref _ctx)); break;
                        case "unmute": Check(ep.SetMute(false, ref _ctx)); break;
                        case "toggle": Check(ep.SetMute(!m, ref _ctx)); break;
                        case "up": target = Pct(v) + 5; break;
                        case "down": target = Pct(v) - 5; break;
                        case "": if (level == null) throw new ArgumentException("give a level or an op"); target = level; break;
                        default: throw new ArgumentException("unknown volume op");
                    }
                    if (target != null)
                    {
                        var t = Math.Max(0, Math.Min(100, target.Value));
                        Check(ep.SetMasterVolumeLevelScalar(t / 100f, ref _ctx));
                        if (t > 0 && m && op != "down") Check(ep.SetMute(false, ref _ctx));
                    }
                    Check(ep.GetMasterVolumeLevelScalar(out v));
                    Check(ep.GetMute(out m));
                    return new Dictionary<string, object> { { "volume", Pct(v) }, { "muted", m }, { "canControl", true } };
                }
                finally { Release(ep); Release(dev); Release(en); }
            }
        }

        static string ProcessName(int pid)
        {
            if (pid == 0) return "System sounds";
            string name;
            if (ProcessNames.TryGetValue(pid, out name)) return name;
            try { using (var p = Process.GetProcessById(pid)) name = p.ProcessName; } catch { name = "Application"; }
            if (ProcessNames.Count > 512) ProcessNames.Clear();
            ProcessNames[pid] = name;
            return name;
        }

        /// <summary>Devices, application sessions and default roles: ControlDeck's DeckAudio.</summary>
        public static object Mixer()
        {
            lock (Gate)
            {
                var devices = new List<object>();
                var sessions = new List<object>();
                var defaults = new Dictionary<string, object>();
                var en = Enumerator();
                try
                {
                    foreach (var flow in new[] { Render, Capture })
                    {
                        var dir = flow == Render ? "output" : "input";
                        string defaultId = null;
                        for (var role = 0; role < 3; role++)
                        {
                            IMMDevice cur;
                            if (en.GetDefaultAudioEndpoint(flow, role, out cur) >= 0 && cur != null)
                            {
                                var id = Id(cur);
                                defaults[dir + ":" + role] = id;
                                if (role == 1) defaultId = id;
                                Release(cur);
                            }
                        }
                        IMMDeviceCollection all;
                        Check(en.EnumAudioEndpoints(flow, Active, out all));
                        int count;
                        Check(all.GetCount(out count));
                        for (var i = 0; i < count; i++)
                        {
                            IMMDevice d = null;
                            IAudioEndpointVolume ep = null;
                            IAudioMeterInformation meter = null;
                            try
                            {
                                Check(all.Item(i, out d));
                                var id = Id(d);
                                ep = Activate<IAudioEndpointVolume>(d);
                                float v; bool m; int channels; float peak = 0;
                                Check(ep.GetMasterVolumeLevelScalar(out v));
                                Check(ep.GetMute(out m));
                                Check(ep.GetChannelCount(out channels));
                                try { meter = Activate<IAudioMeterInformation>(d); meter.GetPeakValue(out peak); } catch { }
                                var levels = new List<int>();
                                for (var c = 0; c < channels; c++) { float cv; ep.GetChannelVolumeLevelScalar(c, out cv); levels.Add(Pct(cv)); }
                                devices.Add(new Dictionary<string, object>
                                {
                                    { "id", id }, { "name", FriendlyName(d) }, { "direction", dir }, { "default", id == defaultId },
                                    { "volume", Pct(v) }, { "muted", m }, { "peak", Math.Round(peak, 4) }, { "channels", channels },
                                    { "canControl", true }, { "channelVolumes", levels },
                                });
                                if (flow == Render) Sessions(d, id, sessions);
                            }
                            catch (COMException) { /* a device can vanish during enumeration */ }
                            catch (InvalidCastException) { }
                            finally { Release(meter); Release(ep); Release(d); }
                        }
                        Release(all);
                    }
                    return new Dictionary<string, object> { { "available", true }, { "error", null }, { "devices", devices }, { "sessions", sessions }, { "defaults", defaults } };
                }
                catch (Exception)
                {
                    return new Dictionary<string, object> { { "available", false }, { "error", "Windows audio is unavailable" }, { "devices", devices }, { "sessions", sessions } };
                }
                finally { Release(en); }
            }
        }

        static void Sessions(IMMDevice d, string deviceId, List<object> into)
        {
            IAudioSessionManager2 mgr = null;
            IAudioSessionEnumerator list = null;
            try
            {
                mgr = Activate<IAudioSessionManager2>(d);
                Check(mgr.GetSessionEnumerator(out list));
                int count;
                Check(list.GetCount(out count));
                for (var i = 0; i < count; i++)
                {
                    IAudioSessionControl2 s = null;
                    try
                    {
                        Check(list.GetSession(i, out s));
                        int state; s.GetState(out state);
                        if (state == 2) continue; // expired
                        int pid; string display, instance;
                        s.GetProcessId(out pid);
                        s.GetDisplayName(out display);
                        Check(s.GetSessionInstanceIdentifier(out instance));
                        var name = pid == 0 ? "System sounds" : string.IsNullOrWhiteSpace(display) || display.StartsWith("@") ? ProcessName(pid) : display;
                        var vol = (ISimpleAudioVolume)s;
                        float v; bool m; float peak = 0;
                        vol.GetMasterVolume(out v);
                        vol.GetMute(out m);
                        try { ((IAudioMeterInformation)s).GetPeakValue(out peak); } catch { }
                        into.Add(new Dictionary<string, object>
                        {
                            { "id", instance }, { "name", name }, { "pid", pid }, { "deviceId", deviceId },
                            { "volume", Pct(v) }, { "muted", m }, { "peak", Math.Round(peak, 4) },
                        });
                    }
                    catch (COMException) { /* a session can end during enumeration; keep the others */ }
                    catch (InvalidCastException) { }
                    finally { Release(s); }
                }
            }
            catch (COMException) { }
            finally { Release(list); Release(mgr); }
        }

        public static object SetDevice(string id, int? volume, bool? muted, int? channel)
        {
            if (string.IsNullOrEmpty(id)) return false;
            if (volume != null && (volume < 0 || volume > 100)) return false;
            lock (Gate)
            {
                var en = Enumerator();
                IMMDevice d = null;
                IAudioEndpointVolume ep = null;
                try
                {
                    if (en.GetDevice(id, out d) < 0 || d == null) return false;
                    int state; d.GetState(out state);
                    if (state != Active) return false;
                    ep = Activate<IAudioEndpointVolume>(d);
                    if (volume != null)
                    {
                        if (channel != null)
                        {
                            int channels; Check(ep.GetChannelCount(out channels));
                            if (channel < 0 || channel >= channels) return false;
                            Check(ep.SetChannelVolumeLevelScalar(channel.Value, volume.Value / 100f, ref _ctx));
                        }
                        else Check(ep.SetMasterVolumeLevelScalar(volume.Value / 100f, ref _ctx));
                    }
                    if (muted != null) Check(ep.SetMute(muted.Value, ref _ctx));
                    return true;
                }
                finally { Release(ep); Release(d); Release(en); }
            }
        }

        public static object SetSession(string id, int? volume, bool? muted)
        {
            if (string.IsNullOrEmpty(id) || (volume != null && (volume < 0 || volume > 100))) return false;
            lock (Gate)
            {
                var en = Enumerator();
                IMMDeviceCollection all = null;
                try
                {
                    Check(en.EnumAudioEndpoints(Render, Active, out all));
                    int count; Check(all.GetCount(out count));
                    for (var i = 0; i < count; i++)
                    {
                        IMMDevice d = null;
                        IAudioSessionManager2 mgr = null;
                        IAudioSessionEnumerator list = null;
                        try
                        {
                            Check(all.Item(i, out d));
                            mgr = Activate<IAudioSessionManager2>(d);
                            Check(mgr.GetSessionEnumerator(out list));
                            int n; Check(list.GetCount(out n));
                            for (var j = 0; j < n; j++)
                            {
                                IAudioSessionControl2 s = null;
                                try
                                {
                                    Check(list.GetSession(j, out s));
                                    string instance; s.GetSessionInstanceIdentifier(out instance);
                                    if (instance != id) continue;
                                    var vol = (ISimpleAudioVolume)s;
                                    if (volume != null) Check(vol.SetMasterVolume(volume.Value / 100f, ref _ctx));
                                    if (muted != null) Check(vol.SetMute(muted.Value, ref _ctx));
                                    return true;
                                }
                                finally { Release(s); }
                            }
                        }
                        catch (COMException) { }
                        finally { Release(list); Release(mgr); Release(d); }
                    }
                    return false;
                }
                finally { Release(all); Release(en); }
            }
        }

        /// <summary>Makes a device the default for one role (0 console, 1 multimedia, 2 communications) or all three.</summary>
        public static object SetDefault(string id, int? role)
        {
            if (string.IsNullOrEmpty(id) || (role != null && (role < 0 || role > 2))) return false;
            var mixer = (Dictionary<string, object>)Mixer();
            var devices = (List<object>)mixer["devices"];
            var device = devices.Cast<Dictionary<string, object>>().FirstOrDefault(x => (string)x["id"] == id);
            if (device == null) return false;
            var roles = role != null ? new[] { role.Value } : new[] { 0, 1, 2 };
            var policy = (IPolicyConfig)new PolicyConfigCom();
            try { foreach (var r in roles) Check(policy.SetDefaultEndpoint(id, r)); }
            finally { Release(policy); }
            var after = (Dictionary<string, object>)((Dictionary<string, object>)Mixer())["defaults"];
            var dir = (string)device["direction"];
            return roles.All(r => { object v; return after.TryGetValue(dir + ":" + r, out v) && (string)v == id; });
        }
    }

    // ------------------------------------------------------------------ keys (KeySender.cs)
    internal static class Keys
    {
        static readonly string[] Modifiers = { "ctrl", "shift", "alt", "win" };
        static readonly Dictionary<string, byte> Special = new Dictionary<string, byte>
        {
            { "enter", 0x0D }, { "tab", 0x09 }, { "esc", 0x1B }, { "space", 0x20 }, { "backspace", 0x08 }, { "delete", 0x2E }, { "insert", 0x2D },
            { "home", 0x24 }, { "end", 0x23 }, { "pageup", 0x21 }, { "pagedown", 0x22 }, { "up", 0x26 }, { "down", 0x28 }, { "left", 0x25 }, { "right", 0x27 },
            { "printscreen", 0x2C }, { "minus", 0xBD }, { "equals", 0xBB }, { "comma", 0xBC }, { "period", 0xBE }, { "slash", 0xBF }, { "semicolon", 0xBA },
            { "playpause", 0xB3 }, { "nexttrack", 0xB0 }, { "prevtrack", 0xB1 }, { "mute", 0xAD }, { "volumeup", 0xAF }, { "volumedown", 0xAE },
        };
        static readonly Dictionary<string, string> Aliases = new Dictionary<string, string>
        {
            { "control", "ctrl" }, { "ctl", "ctrl" }, { "cmd", "win" }, { "command", "win" }, { "super", "win" }, { "meta", "win" }, { "windows", "win" },
            { "option", "alt" }, { "opt", "alt" }, { "return", "enter" }, { "escape", "esc" }, { "del", "delete" }, { "bksp", "backspace" },
            { "pgup", "pageup" }, { "pgdn", "pagedown" }, { "pagedn", "pagedown" }, { "prtsc", "printscreen" }, { "print", "printscreen" },
            { "play", "playpause" }, { "pause", "playpause" }, { "play/pause", "playpause" }, { "next", "nexttrack" }, { "prev", "prevtrack" },
            { "previous", "prevtrack" }, { "volup", "volumeup" }, { "voldown", "volumedown" },
        };

        static string Normalize(string k) { k = k.ToLowerInvariant(); string a; return Aliases.TryGetValue(k, out a) ? a : k; }
        static bool IsFKey(string k) { int n; return (k.Length == 2 || k.Length == 3) && k[0] == 'f' && int.TryParse(k.Substring(1), out n) && n >= 1 && n <= 24; }
        static bool Known(string k) { return (k.Length == 1 && k[0] < 128 && char.IsLetterOrDigit(k[0])) || Special.ContainsKey(k) || IsFKey(k); }

        public static List<List<string>> Parse(string spec)
        {
            var combos = new List<List<string>>();
            foreach (var rawPart in spec.Split(','))
            {
                var part = rawPart.Trim();
                if (part.Length == 0) continue;
                var keys = part.Split('+').Select(x => x.Trim()).Where(x => x.Length > 0).Select(Normalize).ToList();
                if (keys.Count == 0) continue;
                if (keys.Count(k => !Modifiers.Contains(k)) > 1) throw new ArgumentException("\"" + part + "\" has more than one key besides Ctrl / Shift / Alt / Win");
                foreach (var k in keys) if (!Modifiers.Contains(k) && !Known(k)) throw new ArgumentException("unknown key \"" + k + "\"");
                combos.Add(keys);
            }
            if (combos.Count == 0) throw new ArgumentException("no keys given");
            return combos;
        }

        // left-hand modifiers: raw-input apps (Discord) tell the left Shift from a generic one
        static byte Vk(string k)
        {
            switch (k) { case "ctrl": return 0xA2; case "shift": return 0xA0; case "alt": return 0xA4; case "win": return 0x5B; }
            byte b;
            if (Special.TryGetValue(k, out b)) return b;
            if (IsFKey(k)) return (byte)(0x70 + int.Parse(k.Substring(1)) - 1);
            return (byte)char.ToUpperInvariant(k[0]);
        }

        public static void SendKeys(string spec)
        {
            var combos = Parse(spec);
            foreach (var combo in combos)
            {
                var vks = combo.Select(Vk).ToList();
                var inputs = new List<INPUT>();
                foreach (var vk in vks) inputs.Add(Key(vk, false));
                for (var i = vks.Count - 1; i >= 0; i--) inputs.Add(Key(vks[i], true));
                SendInput(inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
                if (combos.Count > 1) Thread.Sleep(60);
            }
        }

        public static void TypeText(string text)
        {
            var inputs = new List<INPUT>();
            foreach (var ch in text.Replace("\r\n", "\n"))
            {
                if (ch == '\n') { inputs.Add(Key(0x0D, false)); inputs.Add(Key(0x0D, true)); continue; }
                inputs.Add(Unicode(ch, false));
                inputs.Add(Unicode(ch, true));
            }
            if (inputs.Count > 0) SendInput(inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
        }

        public static void Tap(byte vk) { SendInput(2, new[] { Key(vk, false), Key(vk, true) }, Marshal.SizeOf(typeof(INPUT))); }

        // arrows, Home/End, Insert/Delete, PageUp/PageDown and the Win key need the "extended" flag
        static bool Extended(byte vk) { return (vk >= 0x21 && vk <= 0x2E) || vk == 0x5B; }

        static INPUT Key(byte vk, bool up)
        {
            var sc = MapVirtualKeyW(vk, 4);
            var extended = Extended(vk) || (sc >> 8) == 0xE0 || (sc >> 8) == 0xE1;
            var i = new INPUT { type = 1 };
            i.u.ki = new KEYBDINPUT { wVk = vk, wScan = (ushort)(sc & 0xFF), dwFlags = (up ? 2u : 0u) | (extended ? 1u : 0u) };
            return i;
        }

        static INPUT Unicode(char ch, bool up)
        {
            var i = new INPUT { type = 1 };
            i.u.ki = new KEYBDINPUT { wScan = ch, dwFlags = 4u | (up ? 2u : 0u) };
            return i;
        }

        [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint mapType);
        [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(int count, INPUT[] inputs, int size);
        [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
        [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
    }

    // ------------------------------------------------------------------ remote desktop input (docs/REMOTE.md)
    // Mouse and keyboard injection for the remote viewer. Keys go in as hardware scan codes, pointer moves as absolute
    // positions on the virtual desktop. Everything held down is tracked so ReleaseAll can let go of it.
    internal static class RemoteInput
    {
        const uint MOVE = 0x0001, LDOWN = 0x0002, LUP = 0x0004, RDOWN = 0x0008, RUP = 0x0010, MDOWN = 0x0020, MUP = 0x0040;
        const uint WHEEL = 0x0800, HWHEEL = 0x1000, VIRTUALDESK = 0x4000, ABSOLUTE = 0x8000;
        const uint KEYUP = 2, SCANCODE = 8, UNICODE = 4, EXTENDED = 1;
        static readonly object Gate = new object();
        static readonly HashSet<int> HeldKeys = new HashSet<int>();     // scan | ext << 16, or vk | 1 << 24
        static readonly HashSet<int> HeldButtons = new HashSet<int>();
        static List<Dictionary<string, object>> _mons = new List<Dictionary<string, object>>();
        static int[] _virt = new int[4];
        static int _monsAt;

        [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct MONITORINFOEX { public int cbSize; public RECT rcMonitor, rcWork; public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice; }
        delegate bool MonitorEnumProc(IntPtr hMon, IntPtr hdc, ref RECT rc, IntPtr data);
        [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorEnumProc proc, IntPtr data);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfoW(IntPtr hMon, ref MONITORINFOEX mi);
        [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
        [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(int count, INPUT[] inputs, int size);
        [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
        [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }

        static void Send(List<INPUT> inputs)
        {
            if (inputs.Count > 0) SendInput(inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
        }

        static INPUT Mouse(uint flags, int dx, int dy, int data)
        {
            var i = new INPUT { type = 0 };
            i.u.mi = new MOUSEINPUT { dx = dx, dy = dy, mouseData = unchecked((uint)data), dwFlags = flags };
            return i;
        }

        static INPUT Kbd(ushort vk, ushort scan, uint flags)
        {
            var i = new INPUT { type = 1 };
            i.u.ki = new KEYBDINPUT { wVk = vk, wScan = scan, dwFlags = flags };
            return i;
        }

        // Physical pixels whatever the helper process's DPI awareness is: ask Windows for per-monitor awareness on this thread.
        static void Refresh()
        {
            IntPtr old = IntPtr.Zero;
            var changed = false;
            try { old = SetThreadDpiAwarenessContext(new IntPtr(-4)); changed = old != IntPtr.Zero; } catch { }
            try
            {
                var list = new List<Dictionary<string, object>>();
                EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr h, IntPtr hdc, ref RECT rc, IntPtr d)
                {
                    var mi = new MONITORINFOEX { cbSize = Marshal.SizeOf(typeof(MONITORINFOEX)) };
                    if (GetMonitorInfoW(h, ref mi))
                        list.Add(new Dictionary<string, object> {
                            { "name", mi.szDevice }, { "x", mi.rcMonitor.left }, { "y", mi.rcMonitor.top },
                            { "w", mi.rcMonitor.right - mi.rcMonitor.left }, { "h", mi.rcMonitor.bottom - mi.rcMonitor.top }, { "primary", (mi.dwFlags & 1) != 0 } });
                    return true;
                }, IntPtr.Zero);
                for (var k = 0; k < list.Count; k++) list[k]["index"] = k;
                lock (Gate)
                {
                    _mons = list;
                    _virt = new[] { GetSystemMetrics(76), GetSystemMetrics(77), Math.Max(1, GetSystemMetrics(78)), Math.Max(1, GetSystemMetrics(79)) };
                    _monsAt = Environment.TickCount;
                }
            }
            finally { if (changed) { try { SetThreadDpiAwarenessContext(old); } catch { } } }
        }

        static void EnsureFresh()
        {
            if (_mons.Count == 0 || unchecked(Environment.TickCount - _monsAt) > 3000) Refresh();
        }

        public static object Monitors()
        {
            Refresh();
            lock (Gate)
                return new Dictionary<string, object> {
                    { "monitors", _mons.Cast<object>().ToList() },
                    { "virtual", new Dictionary<string, object> { { "x", _virt[0] }, { "y", _virt[1] }, { "w", _virt[2] }, { "h", _virt[3] } } } };
        }

        static double Clamp01(double? v) { return v == null || double.IsNaN(v.Value) ? 0 : Math.Max(0, Math.Min(1, v.Value)); }

        // x, y are 0..1 of monitor m; the position becomes the 0..65535 range of the whole virtual desktop.
        public static object Move(int m, double? x, double? y)
        {
            EnsureFresh();
            int mx, my, mw, mh, vx, vy, vw, vh;
            lock (Gate)
            {
                if (_mons.Count == 0) return false;
                var mon = _mons[m >= 0 && m < _mons.Count ? m : 0];
                mx = (int)mon["x"]; my = (int)mon["y"]; mw = (int)mon["w"]; mh = (int)mon["h"];
                vx = _virt[0]; vy = _virt[1]; vw = _virt[2]; vh = _virt[3];
            }
            var px = mx + Clamp01(x) * Math.Max(0, mw - 1);
            var py = my + Clamp01(y) * Math.Max(0, mh - 1);
            var ax = (int)Math.Round((px - vx) * 65535d / Math.Max(1, vw - 1));
            var ay = (int)Math.Round((py - vy) * 65535d / Math.Max(1, vh - 1));
            ax = Math.Max(0, Math.Min(65535, ax)); ay = Math.Max(0, Math.Min(65535, ay));
            Send(new List<INPUT> { Mouse(MOVE | ABSOLUTE | VIRTUALDESK, ax, ay, 0) });
            return true;
        }

        public static object Rel(int dx, int dy)
        {
            Send(new List<INPUT> { Mouse(MOVE, Math.Max(-5000, Math.Min(5000, dx)), Math.Max(-5000, Math.Min(5000, dy)), 0) });
            return true;
        }

        public static object Button(int b, bool down)
        {
            if (b < 0 || b > 2) return false;
            var flag = b == 0 ? (down ? LDOWN : LUP) : b == 1 ? (down ? MDOWN : MUP) : (down ? RDOWN : RUP);
            lock (Gate) { if (down) HeldButtons.Add(b); else HeldButtons.Remove(b); }
            Send(new List<INPUT> { Mouse(flag, 0, 0, 0) });
            return true;
        }

        public static object Wheel(int dy, int dx)
        {
            var l = new List<INPUT>();
            if (dy != 0) l.Add(Mouse(WHEEL, 0, 0, Math.Max(-12000, Math.Min(12000, dy))));
            if (dx != 0) l.Add(Mouse(HWHEEL, 0, 0, Math.Max(-12000, Math.Min(12000, dx))));
            Send(l);
            return true;
        }

        // scan + ext: a hardware scan code (ext = the E0 prefix). vk > 0 is used instead for keys with no plain scan code (Pause).
        public static object Key(int scan, bool ext, int vk, bool down)
        {
            if (vk <= 0 && (scan <= 0 || scan > 0xFF)) return false;
            if (vk > 0xFF) return false;
            var id = vk > 0 ? (vk | (1 << 24)) : (scan | (ext ? 1 << 16 : 0));
            lock (Gate) { if (down) HeldKeys.Add(id); else HeldKeys.Remove(id); }
            Send(new List<INPUT> { KeyEvent(id, down) });
            return true;
        }

        static INPUT KeyEvent(int id, bool down)
        {
            var up = down ? 0u : KEYUP;
            if ((id & (1 << 24)) != 0) return Kbd((ushort)(id & 0xFF), 0, up);
            return Kbd(0, (ushort)(id & 0xFF), SCANCODE | up | ((id & (1 << 16)) != 0 ? EXTENDED : 0u));
        }

        public static object Text(string s)
        {
            var l = new List<INPUT>();
            foreach (var ch in s)
            {
                if (l.Count >= 800) break;
                if (ch == '\r') continue;
                if (ch == '\n') { l.Add(Kbd(0x0D, 0, 0)); l.Add(Kbd(0x0D, 0, KEYUP)); continue; }
                l.Add(Kbd(0, ch, UNICODE)); l.Add(Kbd(0, ch, UNICODE | KEYUP));
            }
            Send(l);
            return true;
        }

        public static object ReleaseAll()
        {
            int[] keys, buttons;
            lock (Gate) { keys = HeldKeys.ToArray(); buttons = HeldButtons.ToArray(); HeldKeys.Clear(); HeldButtons.Clear(); }
            var l = new List<INPUT>();
            foreach (var k in keys) l.Add(KeyEvent(k, false));
            foreach (var b in buttons) l.Add(Mouse(b == 0 ? LUP : b == 1 ? MUP : RUP, 0, 0, 0));
            Send(l);
            return keys.Length + buttons.Length;
        }
    }

    // ------------------------------------------------------------------ privacy (PrivacyMonitor.cs)
    internal static class Privacy
    {
        public static object Snapshot()
        {
            var running = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var p in Process.GetProcesses()) using (p) { try { running.Add(p.ProcessName); } catch { } }
            var mic = ConsentStore("microphone", running);
            var cam = ConsentStore("webcam", running);
            return new Dictionary<string, object> { { "mic", mic.Count > 0 }, { "camera", cam.Count > 0 }, { "micApps", mic }, { "cameraApps", cam } };
        }

        /// <summary>
        /// Apps whose last use of the capability started but has not stopped. A crashed app leaves such an entry
        /// behind, so desktop apps must still be running, and store apps must have started within 12 hours.
        /// </summary>
        static List<string> ConsentStore(string capability, HashSet<string> running)
        {
            var staleBefore = DateTime.Now.AddHours(-12).ToFileTime();
            var apps = new List<string>();
            using (var root = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\" + capability))
            {
                if (root == null) return apps;
                Scan(root, false, running, staleBefore, apps);
            }
            return apps.Distinct().ToList();
        }

        static void Scan(RegistryKey key, bool desktopApps, HashSet<string> running, long staleBefore, List<string> apps)
        {
            foreach (var name in key.GetSubKeyNames())
            {
                using (var sub = key.OpenSubKey(name))
                {
                    if (sub == null) continue;
                    if (name == "NonPackaged") { Scan(sub, true, running, staleBefore, apps); continue; }
                    var stop = sub.GetValue("LastUsedTimeStop");
                    var start = sub.GetValue("LastUsedTimeStart");
                    if (!(stop is long) || (long)stop != 0 || !(start is long) || (long)start <= 0) continue;
                    if (desktopApps ? !running.Contains(FriendlyExe(name)) : (long)start < staleBefore) continue;
                    apps.Add(desktopApps ? FriendlyExe(name) : FriendlyPackage(name));
                }
            }
        }

        static string FriendlyExe(string key) { return Path.GetFileNameWithoutExtension(key.Replace('#', '\\')); }
        static string FriendlyPackage(string key) { var n = key.Split('_')[0]; return n.Contains(".") ? n.Substring(n.LastIndexOf('.') + 1) : n; }
    }

    // ------------------------------------------------------------------ displays (ControlDeck.Windows.cs)
    internal static class Display
    {
        static readonly object Gate = new object();

        public static object Monitors()
        {
            lock (Gate)
            {
                var list = new List<object>();
                var wmiUsed = false;
                foreach (var s in System.Windows.Forms.Screen.AllScreens)
                {
                    var mode = Mode(s.DeviceName);
                    int? brightness = Physical(s, h =>
                    {
                        uint min, cur, max;
                        return GetMonitorBrightness(h, out min, out cur, out max) && max > min ? (int?)Math.Round((cur - min) * 100d / (max - min)) : null;
                    });
                    // A laptop's own panel has no DDC/CI; Windows exposes it through WMI instead (one internal panel).
                    if (brightness == null && !wmiUsed) { brightness = WmiBrightness(); if (brightness != null) wmiUsed = true; }
                    list.Add(new Dictionary<string, object>
                    {
                        { "id", s.DeviceName }, { "name", s.DeviceName + (s.Primary ? " (primary)" : "") }, { "brightness", brightness },
                        { "width", (int)mode.Width }, { "height", (int)mode.Height }, { "hz", (int)mode.Frequency },
                    });
                }
                return list;
            }
        }

        public static object Brightness(string id, int value)
        {
            if (value < 0 || value > 100) return false;
            lock (Gate)
            {
                var screen = System.Windows.Forms.Screen.AllScreens.FirstOrDefault(s => s.DeviceName == id);
                if (screen == null) return false;
                var ok = Physical(screen, h =>
                {
                    uint min, cur, max;
                    return GetMonitorBrightness(h, out min, out cur, out max) && SetMonitorBrightness(h, min + (uint)Math.Round((max - min) * value / 100d)) ? (int?)1 : null;
                }) == 1;
                if (!ok && WmiBrightness() != null) ok = WmiSetBrightness(value);
                return ok;
            }
        }

        static int? WmiBrightness()
        {
            try
            {
                using (var searcher = new System.Management.ManagementObjectSearcher(@"root\wmi", "SELECT CurrentBrightness FROM WmiMonitorBrightness"))
                    foreach (System.Management.ManagementObject o in searcher.Get())
                        using (o) return Convert.ToInt32(o["CurrentBrightness"]);
            }
            catch { }
            return null;
        }

        static bool WmiSetBrightness(int value)
        {
            try
            {
                using (var searcher = new System.Management.ManagementObjectSearcher(@"root\wmi", "SELECT * FROM WmiMonitorBrightnessMethods"))
                    foreach (System.Management.ManagementObject o in searcher.Get())
                        using (o) { o.InvokeMethod("WmiSetBrightness", new object[] { (uint)1, (byte)value }); return true; }
            }
            catch { }
            return false;
        }

        static int? Physical(System.Windows.Forms.Screen screen, Func<IntPtr, int?> use)
        {
            var monitor = MonitorFromPoint(new POINT { X = screen.Bounds.Left + 1, Y = screen.Bounds.Top + 1 }, 2);
            uint count;
            if (!GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, out count) || count == 0 || count > 16) return null;
            var items = new PHYSICAL_MONITOR[count];
            if (!GetPhysicalMonitorsFromHMONITOR(monitor, count, items)) return null;
            try { foreach (var item in items) { var v = use(item.Handle); if (v != null) return v; } return null; }
            finally { DestroyPhysicalMonitors(count, items); }
        }

        public static object Profile(string id, int width, int height, int hz, int? x, int? y)
        {
            if (!System.Windows.Forms.Screen.AllScreens.Any(s => s.DeviceName == id)) return false;
            if (width < 320 || width > 16384 || height < 200 || height > 16384 || hz < 0 || hz > 1000) return false;
            var mode = Mode(id);
            mode.Width = (uint)width; mode.Height = (uint)height;
            mode.Fields = 0x80000 | 0x100000;
            if (hz > 0) { mode.Frequency = (uint)hz; mode.Fields |= 0x400000; }
            if (x != null && y != null) { mode.X = Math.Max(-32768, Math.Min(32768, x.Value)); mode.Y = Math.Max(-32768, Math.Min(32768, y.Value)); mode.Fields |= 0x20; }
            return ChangeDisplaySettingsEx(id, ref mode, IntPtr.Zero, 0, IntPtr.Zero) == 0;
        }

        public static object Off()
        {
            // HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, 2 = off
            PostMessage(new IntPtr(0xFFFF), 0x0112, new IntPtr(0xF170), new IntPtr(2));
            return true;
        }

        static DEVMODE Mode(string id)
        {
            var mode = new DEVMODE { Size = (ushort)Marshal.SizeOf(typeof(DEVMODE)), DeviceName = "", FormName = "" };
            EnumDisplaySettingsEx(id, -1, ref mode, 0);
            return mode;
        }

        [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PHYSICAL_MONITOR { public IntPtr Handle; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description; }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct DEVMODE
        {
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
            public ushort SpecVersion, DriverVersion, Size, DriverExtra; public uint Fields;
            public int X, Y; public uint Orientation, FixedOutput;
            public short Color, Duplex, YResolution, TTOption, Collate;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string FormName;
            public ushort LogPixels; public uint Bits, Width, Height, Flags, Frequency, IcmMethod, IcmIntent, Media, Dither, Reserved1, Reserved2, PanningWidth, PanningHeight;
        }
        [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT point, uint flags);
        [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr h, out uint count);
        [DllImport("dxva2.dll", CharSet = CharSet.Unicode)] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr h, uint count, [Out] PHYSICAL_MONITOR[] monitors);
        [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint count, PHYSICAL_MONITOR[] monitors);
        [DllImport("dxva2.dll")] static extern bool GetMonitorBrightness(IntPtr h, out uint min, out uint current, out uint max);
        [DllImport("dxva2.dll")] static extern bool SetMonitorBrightness(IntPtr h, uint brightness);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsEx(string name, int mode, ref DEVMODE settings, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsEx(string name, ref DEVMODE settings, IntPtr window, uint flags, IntPtr parameter);
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    }

    // ------------------------------------------------------------------ windows and power (ControlDeck.Windows.cs)
    internal static class Windows
    {
        static IntPtr Window(string process)
        {
            if (string.IsNullOrEmpty(process)) return IntPtr.Zero;
            var name = Path.GetFileNameWithoutExtension(process);
            if (name.Length == 0) return IntPtr.Zero; // a folder: an empty name would match every process
            var session = Process.GetCurrentProcess().SessionId;
            var processes = Process.GetProcessesByName(name);
            try
            {
                foreach (var p in processes) if (p.SessionId == session && p.MainWindowHandle != IntPtr.Zero) return p.MainWindowHandle;
                return IntPtr.Zero;
            }
            finally { foreach (var p in processes) p.Dispose(); }
        }

        /// <summary>Which of these programs (paths or names) have a window in this session.</summary>
        public static object Running(List<string> names)
        {
            var map = new Dictionary<string, object>();
            foreach (var n in names.Distinct()) { try { map[n] = Window(n) != IntPtr.Zero; } catch { map[n] = false; } }
            return map;
        }

        public static object Focus(string process)
        {
            var h = Window(process);
            if (h == IntPtr.Zero) return false;
            ShowWindow(h, 9);
            // Windows only lets the process that received the last input take the foreground: an Alt tap counts.
            keybd_event(0x12, 0, 0, UIntPtr.Zero);
            keybd_event(0x12, 0, 2, UIntPtr.Zero);
            return SetForegroundWindow(h);
        }

        public static object Layout(string process, string layout)
        {
            var h = Window(process);
            if (h == IntPtr.Zero) return false;
            var area = System.Windows.Forms.Screen.FromHandle(h).WorkingArea;
            if (layout == "max") { ShowWindow(h, 3); return true; }
            System.Drawing.Rectangle r;
            switch (layout ?? "left")
            {
                case "left": r = new System.Drawing.Rectangle(area.Left, area.Top, area.Width / 2, area.Height); break;
                case "right": r = new System.Drawing.Rectangle(area.Left + area.Width / 2, area.Top, area.Width / 2, area.Height); break;
                case "center": r = new System.Drawing.Rectangle(area.Left + area.Width / 8, area.Top + area.Height / 8, area.Width * 3 / 4, area.Height * 3 / 4); break;
                default: return false;
            }
            ShowWindow(h, 9);
            return SetWindowPos(h, IntPtr.Zero, r.X, r.Y, r.Width, r.Height, 0x14);
        }

        /// <summary>Starts a configured shortcut the way Explorer would (programs, URLs, shell: and ms-settings: addresses).</summary>
        public static object Start(string file, string args, string cwd)
        {
            if (string.IsNullOrWhiteSpace(file)) throw new ArgumentException("The shortcut has no command");
            var psi = new ProcessStartInfo(file, args ?? "") { UseShellExecute = true };
            if (!string.IsNullOrEmpty(cwd)) psi.WorkingDirectory = cwd;
            try { using (Process.Start(psi)) { } }
            catch (System.ComponentModel.Win32Exception ex)
            {
                // Windows Terminal (wt.exe) is not part of Windows 10: fall back to PowerShell, then cmd (Shortcuts.cs)
                var name = file.Trim().ToLowerInvariant();
                if (ex.NativeErrorCode != 2 || (name != "wt.exe" && name != "wt")) throw;
                var sys = Environment.SystemDirectory;
                var alt = new[] { Path.Combine(sys, @"WindowsPowerShell\v1.0\powershell.exe"), Path.Combine(sys, "cmd.exe") }.FirstOrDefault(File.Exists);
                if (alt == null) throw;
                var start = new ProcessStartInfo(alt) { UseShellExecute = false };
                if (!string.IsNullOrEmpty(cwd)) start.WorkingDirectory = cwd;
                using (Process.Start(start)) { }
            }
            return true;
        }

        public static object Sleep()
        {
            // answer first: the computer is asleep a moment later
            new Thread(delegate () { Thread.Sleep(500); SetSuspendState(false, false, false); }) { IsBackground = false }.Start();
            return true;
        }

        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int mode);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int width, int height, uint flags);
        [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
        [DllImport("powrprof.dll", SetLastError = true)] static extern bool SetSuspendState(bool hibernate, bool force, bool disableWake);
    }

    // ------------------------------------------------------------------ MIDI out (ControlDeck.Midi.cs) through winmm
    internal static class Midi
    {
        public static object Ports()
        {
            var list = new List<object>();
            var n = midiOutGetNumDevs();
            for (var i = 0; i < n; i++)
            {
                var caps = new MIDIOUTCAPS();
                if (midiOutGetDevCaps(new UIntPtr((uint)i), ref caps, (uint)Marshal.SizeOf(typeof(MIDIOUTCAPS))) == 0)
                    list.Add(new Dictionary<string, object> { { "id", i.ToString() }, { "name", caps.szPname }, { "kind", "midi" } });
            }
            return list;
        }

        /// <summary>Wire-order channel bytes such as "B0 07 {value}"; system messages and SysEx are refused.</summary>
        internal static int Parse(string message, int value)
        {
            if (value < 0 || value > 127) throw new ArgumentException("MIDI values are 0-127");
            var pieces = message.Split(new[] { ' ', ',', ':' }, StringSplitOptions.RemoveEmptyEntries);
            if (pieces.Length < 2 || pieces.Length > 3) throw new ArgumentException("Use MIDI wire-order bytes, e.g. B0 07 {value}");
            var bytes = pieces.Select(p => p.Trim() == "{value}" ? (byte)value : byte.Parse(p.Trim(), System.Globalization.NumberStyles.HexNumber)).ToArray();
            if (bytes[0] < 0x80 || bytes[0] >= 0xF0 || bytes.Skip(1).Any(b => b > 127)) throw new ArgumentException("Invalid MIDI channel message");
            var length = (bytes[0] & 0xF0) == 0xC0 || (bytes[0] & 0xF0) == 0xD0 ? 2 : 3;
            if (bytes.Length != length) throw new ArgumentException("Wrong MIDI message length");
            return bytes[0] | bytes[1] << 8 | (bytes.Length == 3 ? bytes[2] << 16 : 0);
        }

        public static object Send(int port, string message, int value)
        {
            if (port < 0 || port >= midiOutGetNumDevs()) throw new ArgumentException("MIDI port is unavailable");
            var packed = Parse(message, value);
            IntPtr h;
            if (midiOutOpen(out h, new UIntPtr((uint)port), IntPtr.Zero, IntPtr.Zero, 0) != 0) throw new InvalidOperationException("The MIDI port is busy or unavailable");
            try
            {
                midiOutShortMsg(h, (uint)packed);
                if ((packed & 0xF0) == 0x90 && ((packed >> 16) & 127) > 0)
                {
                    // Pads are momentary: never leave a note sounding after a lost connection.
                    try { Thread.Sleep(120); } finally { midiOutShortMsg(h, (uint)((packed & 0xFF0F) | 0x80)); }
                }
            }
            finally { midiOutClose(h); }
            return true;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct MIDIOUTCAPS { public ushort wMid, wPid; public uint vDriverVersion; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szPname; public ushort wTechnology, wVoices, wNotes, wChannelMask; public uint dwSupport; }
        [DllImport("winmm.dll")] static extern int midiOutGetNumDevs();
        [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern int midiOutGetDevCaps(UIntPtr id, ref MIDIOUTCAPS caps, uint size);
        [DllImport("winmm.dll")] static extern int midiOutOpen(out IntPtr handle, UIntPtr id, IntPtr callback, IntPtr instance, uint flags);
        [DllImport("winmm.dll")] static extern int midiOutShortMsg(IntPtr handle, uint message);
        [DllImport("winmm.dll")] static extern int midiOutClose(IntPtr handle);
    }

    // ------------------------------------------------------------------ soundboard and radio: WPF MediaPlayer on its own STA thread
    internal static class Sound
    {
        static readonly object Gate = new object();
        static System.Windows.Threading.Dispatcher _dispatcher;
        static readonly Dictionary<string, System.Windows.Media.MediaPlayer> Players = new Dictionary<string, System.Windows.Media.MediaPlayer>();

        static System.Windows.Threading.Dispatcher Dispatcher()
        {
            lock (Gate)
            {
                if (_dispatcher != null) return _dispatcher;
                var ready = new ManualResetEvent(false);
                var t = new Thread(delegate ()
                {
                    _dispatcher = System.Windows.Threading.Dispatcher.CurrentDispatcher;
                    ready.Set();
                    System.Windows.Threading.Dispatcher.Run();
                });
                t.SetApartmentState(ApartmentState.STA);
                t.IsBackground = true;
                t.Start();
                ready.WaitOne(5000);
                return _dispatcher;
            }
        }

        /// <summary>Plays a local file or an http(s) stream; waits briefly so a broken stream reports failure.</summary>
        public static object Play(string id, string target, int volume)
        {
            if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(target)) throw new ArgumentException("Nothing to play");
            Uri uri;
            if (!Uri.TryCreate(target, UriKind.Absolute, out uri) || !(uri.Scheme == "http" || uri.Scheme == "https" || uri.Scheme == "file"))
            {
                if (!File.Exists(target)) throw new FileNotFoundException("Sound file not found");
                uri = new Uri(Path.GetFullPath(target));
            }
            if (uri.Scheme == "file" && !File.Exists(uri.LocalPath)) throw new FileNotFoundException("Sound file not found");
            Stop(id);
            var opened = new ManualResetEvent(false);
            var failed = false;
            Dispatcher().Invoke(new Action(delegate ()
            {
                var p = new System.Windows.Media.MediaPlayer();
                p.Volume = Math.Max(0, Math.Min(100, volume)) / 100.0;
                p.MediaOpened += delegate { opened.Set(); };
                p.MediaFailed += delegate { failed = true; opened.Set(); Ended(id, p); };
                p.MediaEnded += delegate { Ended(id, p); };
                p.Open(uri);
                p.Play();
                lock (Gate) Players[id] = p;
            }));
            opened.WaitOne(uri.Scheme == "file" ? 2000 : 4000);
            if (failed) throw new InvalidOperationException("The audio could not be played");
            return true;
        }

        static void Ended(string id, System.Windows.Media.MediaPlayer p)
        {
            lock (Gate) { System.Windows.Media.MediaPlayer cur; if (Players.TryGetValue(id, out cur) && ReferenceEquals(cur, p)) Players.Remove(id); }
            try { p.Close(); } catch { }
        }

        public static void Stop(string id)
        {
            List<System.Windows.Media.MediaPlayer> stop;
            lock (Gate)
            {
                stop = Players.Where(kv => string.IsNullOrEmpty(id) || kv.Key == id).Select(kv => kv.Value).ToList();
                foreach (var k in Players.Keys.Where(k => string.IsNullOrEmpty(id) || k == id).ToList()) Players.Remove(k);
                if (stop.Count == 0 || _dispatcher == null) return;
            }
            _dispatcher.Invoke(new Action(delegate () { foreach (var p in stop) { try { p.Stop(); p.Close(); } catch { } } }));
        }

        public static void StopAll() { Stop(null); }

        public static object Playing() { lock (Gate) return Players.Keys.ToList(); }
    }

    // ------------------------------------------------------------------ PC-audio listening: WASAPI loopback of the default output
    internal static class Listen
    {
        sealed class Session
        {
            public readonly object Gate = new object();
            public readonly Queue<byte[]> Chunks = new Queue<byte[]>();
            public volatile bool Stop;
            public long LastRead = Environment.TickCount;
            public int Rate, Channels;
        }
        static readonly object Gate = new object();
        static readonly Dictionary<string, Session> Sessions = new Dictionary<string, Session>();

        public static object Start()
        {
            lock (Gate) if (Sessions.Count >= 2) throw new InvalidOperationException("Two listeners already");
            var s = new Session();
            var id = Guid.NewGuid().ToString("N");
            var ready = new ManualResetEvent(false);
            Exception error = null;
            var t = new Thread(delegate () { Capture(s, ready, ref error); }) { IsBackground = true };
            t.SetApartmentState(ApartmentState.MTA);
            t.Start();
            if (!ready.WaitOne(4000)) { s.Stop = true; throw new TimeoutException("Audio capture did not start"); }
            if (error != null) throw error;
            lock (Gate) Sessions[id] = s;
            return new Dictionary<string, object> { { "id", id }, { "rate", s.Rate }, { "channels", s.Channels }, { "bits", 16 }, { "encoding", "Pcm" } };
        }

        public static object Read(string id)
        {
            Session s;
            lock (Gate) if (id == null || !Sessions.TryGetValue(id, out s)) throw new InvalidOperationException("Listening has ended");
            var parts = new List<object>();
            lock (s.Gate)
            {
                s.LastRead = Environment.TickCount;
                while (s.Chunks.Count > 0) parts.Add(Convert.ToBase64String(s.Chunks.Dequeue()));
            }
            return new Dictionary<string, object> { { "rate", s.Rate }, { "channels", s.Channels }, { "bits", 16 }, { "encoding", "Pcm" }, { "packets", parts } };
        }

        public static void Stop(string id)
        {
            lock (Gate)
            {
                Session s;
                if (id != null && Sessions.TryGetValue(id, out s)) { s.Stop = true; Sessions.Remove(id); }
            }
        }

        public static void StopAll() { lock (Gate) { foreach (var s in Sessions.Values) s.Stop = true; Sessions.Clear(); } }

        static void Capture(Session s, ManualResetEvent ready, ref Exception error)
        {
            IMMDeviceEnumerator en = null; IMMDevice dev = null; IAudioClient client = null; IAudioCaptureClient capture = null;
            IntPtr format = IntPtr.Zero;
            try
            {
                en = CoreAudio.Enumerator();
                CoreAudio.Check(en.GetDefaultAudioEndpoint(0, 1, out dev));
                client = CoreAudio.Activate<IAudioClient>(dev);
                CoreAudio.Check(client.GetMixFormat(out format));
                var tag = (ushort)Marshal.ReadInt16(format, 0);
                var channels = (ushort)Marshal.ReadInt16(format, 2);
                var rate = Marshal.ReadInt32(format, 4);
                var block = (ushort)Marshal.ReadInt16(format, 12);
                var bits = (ushort)Marshal.ReadInt16(format, 14);
                var isFloat = tag == 3;
                if (tag == 0xFFFE)
                {
                    var sub = new byte[16]; Marshal.Copy(IntPtr.Add(format, 24), sub, 0, 16);
                    isFloat = new Guid(sub) == new Guid("00000003-0000-0010-8000-00aa00389b71");
                }
                // AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, a one-second buffer
                CoreAudio.Check(client.Initialize(0, 0x00020000, 10000000, 0, format, IntPtr.Zero));
                var iid = typeof(IAudioCaptureClient).GUID;
                object svc;
                CoreAudio.Check(client.GetService(ref iid, out svc));
                capture = (IAudioCaptureClient)svc;
                var outChannels = Math.Min(2, (int)channels);
                s.Rate = rate; s.Channels = outChannels;
                CoreAudio.Check(client.Start());
                ready.Set();
                while (!s.Stop)
                {
                    // a reader that went away without saying so (the hub restarted the request) ends the capture
                    if (Environment.TickCount - s.LastRead > 5000) break;
                    Thread.Sleep(20);
                    int packet;
                    while (capture.GetNextPacketSize(out packet) >= 0 && packet > 0)
                    {
                        IntPtr data; int frames, flags; long pos, qpc;
                        if (capture.GetBuffer(out data, out frames, out flags, out pos, out qpc) < 0) break;
                        try
                        {
                            if ((flags & 2) != 0 || frames <= 0) continue; // silent
                            var raw = new byte[frames * block];
                            Marshal.Copy(data, raw, 0, raw.Length);
                            var pcm = new byte[frames * outChannels * 2];
                            for (var f = 0; f < frames; f++)
                                for (var c = 0; c < outChannels; c++)
                                {
                                    var at = f * block + c * (bits / 8);
                                    float v;
                                    if (isFloat && bits == 32) v = BitConverter.ToSingle(raw, at);
                                    else if (bits == 16) v = BitConverter.ToInt16(raw, at) / 32768f;
                                    else if (bits == 32) v = BitConverter.ToInt32(raw, at) / 2147483648f;
                                    else if (bits == 24) v = ((raw[at] << 8 | raw[at + 1] << 16 | raw[at + 2] << 24) >> 8) / 8388608f;
                                    else v = 0;
                                    var n = (short)Math.Max(-32768, Math.Min(32767, Math.Round(v * 32767)));
                                    var o = (f * outChannels + c) * 2;
                                    pcm[o] = (byte)(n & 0xFF); pcm[o + 1] = (byte)((n >> 8) & 0xFF);
                                }
                            lock (s.Gate) { s.Chunks.Enqueue(pcm); while (s.Chunks.Count > 24) s.Chunks.Dequeue(); }
                        }
                        finally { capture.ReleaseBuffer(frames); }
                    }
                }
                client.Stop();
            }
            catch (Exception ex) { error = ex; ready.Set(); }
            finally
            {
                s.Stop = true;
                if (format != IntPtr.Zero) Marshal.FreeCoTaskMem(format);
                CoreAudio.Release(capture); CoreAudio.Release(client); CoreAudio.Release(dev); CoreAudio.Release(en);
            }
        }
    }

    // ------------------------------------------------------------------ device batteries (BatteryMonitor.cs)
    internal static class Batteries
    {
        public static object List()
        {
            var found = new List<Tuple<string, int, string>>();
            var battery = new DEVPROPKEY { fmtid = new Guid("104EA319-6EE2-4701-BD47-8DDBF425BBE5"), pid = 2 };
            var friendly = new DEVPROPKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
            var set = SetupDiGetClassDevsW(IntPtr.Zero, null, IntPtr.Zero, 0x2 | 0x4);
            if (set == IntPtr.Zero || set == new IntPtr(-1)) return new List<object>();
            try
            {
                var data = new SP_DEVINFO_DATA { cbSize = (uint)Marshal.SizeOf(typeof(SP_DEVINFO_DATA)) };
                var buf = new byte[1024];
                var idBuf = new char[512];
                for (uint i = 0; SetupDiEnumDeviceInfo(set, i, ref data); i++)
                {
                    int req;
                    if (!SetupDiGetDeviceInstanceIdW(set, ref data, idBuf, idBuf.Length, out req)) continue;
                    var id = new string(idBuf).TrimEnd('\0');
                    if (!id.StartsWith("BTH", StringComparison.OrdinalIgnoreCase)) continue;
                    uint type, size;
                    if (!SetupDiGetDevicePropertyW(set, ref data, ref battery, out type, buf, (uint)buf.Length, out size, 0) || size < 1) continue;
                    int level = buf[0];
                    if (level > 100) continue;
                    var name = SetupDiGetDevicePropertyW(set, ref data, ref friendly, out type, buf, (uint)buf.Length, out size, 0)
                        ? Encoding.Unicode.GetString(buf, 0, (int)size).TrimEnd('\0') : "Bluetooth device";
                    found.Add(Tuple.Create(name, level, id));
                }
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
            // the same model paired twice (a mouse on two Easy-Switch channels): tell them apart by the address
            return found.Select(f =>
            {
                var dupes = found.Count(x => x.Item1 == f.Item1) > 1;
                var addr = Regex.Match(f.Item3, @"DEV_([0-9A-F]{12})", RegexOptions.IgnoreCase);
                var name = dupes && addr.Success ? f.Item1 + " (" + addr.Groups[1].Value.Substring(8) + ")" : f.Item1;
                return (object)new Dictionary<string, object> { { "name", name }, { "level", f.Item2 } };
            }).ToList();
        }

        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern IntPtr SetupDiGetClassDevsW(IntPtr guid, string enumerator, IntPtr parent, uint flags);
        [DllImport("setupapi.dll")] static extern bool SetupDiEnumDeviceInfo(IntPtr set, uint index, ref SP_DEVINFO_DATA data);
        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInstanceIdW(IntPtr set, ref SP_DEVINFO_DATA data, char[] id, int size, out int required);
        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern bool SetupDiGetDevicePropertyW(IntPtr set, ref SP_DEVINFO_DATA data, ref DEVPROPKEY key, out uint type, byte[] buffer, uint size, out uint required, uint flags);
        [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
        [StructLayout(LayoutKind.Sequential)] struct SP_DEVINFO_DATA { public uint cbSize; public Guid ClassGuid; public uint DevInst; public IntPtr Reserved; }
        [StructLayout(LayoutKind.Sequential)] struct DEVPROPKEY { public Guid fmtid; public uint pid; }
    }
}
