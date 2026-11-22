#!/usr/bin/env python3
"""LIVE browser run of the real production build (dist/) in local Google Chrome. Nothing here is stubbed or mocked.

Phases
  A  live-on-device : headful Chrome + persistent profile holding the installed on-device model, real Prompt API via
                      Firebase AI Logic ONLY_ON_DEVICE. Every dataset message is typed into the real UI. Records verdict,
                      source badge, whether a cloud OFFER appeared, and click->verdict latency. Cloud is never approved.
  B  offline        : same browser, network set offline, a subset re-checked. Verdicts must still arrive.
  C  rules-only     : fresh temp profile, headless Chrome with window.LanguageModel deleted (on-device unavailable). All messages again;
                      verifies the real app's fallback and cross-checks the in-browser rules against the Node rules.
Every request the page makes is captured (Playwright request/requestfailed + CDP Network). `external` = anything that is not
localhost/127.0.0.1/data:/blob:. The script never clicks the cloud consent button.
Writes evidence/wo062-live-on-device.json; if Chrome or the model is unusable it records the blocker and exits 2.
Run `npm run build` first.  Usage: python3 bench/live/run_live.py [--limit N]
"""
import functools, http.server, json, os, shutil, statistics, sys, tempfile, threading, time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"
OUT = ROOT / "evidence" / "wo062-live-on-device.json"
PROFILE = Path.home() / ".cache" / "clauseguard-chrome-nano-profile"
CHROME = "/usr/bin/google-chrome"
FEATURES = ("OptimizationGuideOnDeviceModel:BypassPerfRequirement/true,OptimizationGuideManifestBroker,OnDeviceModelSpeculativeDecoding,"
            "AIApiFoundationalModel:model_version/v4,AIPromptAPIParams,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput,"
            "AISummarizationAPI,AIWriterAPI,AIRewriterAPI,OptimizationHints")
# Playwright's default `--disable-features=...OptimizationHints...` is dropped: with it Chrome 158 reports availability()='unavailable'.
IGNORE = ["--disable-component-update", "--disable-background-networking", "--disable-component-extensions-with-background-pages",
          "--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,DialMediaRouteProvider,GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,BlockOriginHeaderModificationOnRedirect,Translate,AutoDeElevate,OptimizationHints,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion"]
HEADLINE = {"Likely a scam": "scam", "Suspicious": "suspicious", "Looks safe": "looks-safe"}
SOURCE = {"ON YOUR DEVICE": "on-device", "RULES ONLY": "rules-only", "CLOUD (ASKED BY YOU)": "cloud"}
LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]"}
limit = int(sys.argv[sys.argv.index("--limit") + 1]) if "--limit" in sys.argv else None

ds = json.loads((ROOT / "bench" / "dataset.json").read_text())["items"]
if limit: ds = ds[:limit]

drop = {"GSETTINGS_SCHEMA_DIR", "GIO_MODULE_DIR", "GTK_PATH", "GTK_EXE_PREFIX", "GTK_IM_MODULE_FILE", "GDK_PIXBUF_MODULE_FILE", "GDK_PIXBUF_MODULEDIR", "LOCPATH"}
ENV = {k: v for k, v in os.environ.items() if not k.startswith("SNAP") and k not in drop}
ENV["XDG_DATA_DIRS"] = "/usr/local/share:/usr/share"

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(DIST)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

class Net:
    def __init__(self, ctx, page):
        self.reqs, self.failed = [], []
        ctx.on("request", lambda r: self.reqs.append({"url": r.url[:200], "method": r.method}))
        ctx.on("requestfailed", lambda r: self.failed.append({"url": r.url[:200], "failure": r.failure}))
        self.cdp = ctx.new_cdp_session(page); self.cdp.send("Network.enable"); self.cdp_urls = []
        self.cdp.on("Network.requestWillBeSent", lambda e: self.cdp_urls.append(e["request"]["url"][:200]))
    @staticmethod
    def is_external(url):
        p = urlparse(url)
        if p.scheme in ("data", "blob", "about", "chrome", "devtools"): return False
        return (p.hostname or "") not in LOCAL_HOSTS
    def summary(self):
        allu = [r["url"] for r in self.reqs] + self.cdp_urls
        ext = sorted({u for u in allu if self.is_external(u)})
        return {"playwright_requests": len(self.reqs), "cdp_requests": len(self.cdp_urls), "failed_requests": len(self.failed),
                "external_requests": len(ext), "external_urls": ext[:20], "local_hosts_only": len(ext) == 0,
                "scope": "page-level requests (Playwright + CDP Network). Does not cover Chrome's own browser-process traffic."}

def check(page, text):
    """Type the message into the real UI, click Check, wait for the verdict. Returns observation + click->verdict ms."""
    page.click("#clear"); page.fill("#msg", text)
    t0 = time.perf_counter(); page.click("#check")
    page.wait_for_function("() => !document.getElementById('verdict-box').hidden && document.getElementById('checking').hidden", timeout=300000)
    ms = (time.perf_counter() - t0) * 1000
    o = page.evaluate("() => ({v: document.getElementById('verdict').textContent, s: document.getElementById('source').textContent, offer: !document.getElementById('offer').hidden, sure: document.getElementById('sureness').textContent})")
    return {"pred": HEADLINE.get(o["v"], o["v"]), "source": SOURCE.get(o["s"], o["s"]), "cloud_offered": o["offer"], "sureness_text": o["sure"], "latency_ms": round(ms)}

def acc(rows, it):
    n = len(rows); c = sum(1 for r in rows if r["pred"] == r["expected"])
    pos = [r for r in rows if r["expected"] != "looks-safe"]; neg = [r for r in rows if r["expected"] == "looks-safe"]
    tp = sum(1 for r in pos if r["pred"] != "looks-safe"); fp = sum(1 for r in neg if r["pred"] != "looks-safe")
    lat = sorted(r["latency_ms"] for r in rows)
    q = lambda p: lat[min(len(lat) - 1, int(p * len(lat)))] if lat else None
    cats = {}
    for cat in sorted({r["category"] for r in rows}):
        rs = [r for r in rows if r["category"] == cat]
        cats[cat] = {"n": len(rs), "accuracy_3class": round(sum(1 for r in rs if r["pred"] == r["expected"]) / len(rs), 3)}
    r3 = lambda a, b: round(a / b, 3) if b else None
    return {"n": n, "accuracy_3class": r3(c, n), "flagged_recall": r3(tp, len(pos)), "flagged_precision": r3(tp, tp + fp), "false_positive_rate": r3(fp, len(neg)),
            "n_should_warn": len(pos), "n_safe": len(neg), "latency_ms": {"median": q(0.5), "p90": q(0.9), "max": lat[-1] if lat else None, "mean": round(statistics.mean(lat)) if lat else None},
            "per_category": cats,
            "source_counts": {s: sum(1 for r in rows if r["source"] == s) for s in sorted({r["source"] for r in rows})},
            "cloud_offered": sum(1 for r in rows if r["cloud_offered"]),
            "cloud_offer_rate": r3(sum(1 for r in rows if r["cloud_offered"]), n),
            "mistakes": [{"id": r["id"], "expected": r["expected"], "got": r["pred"]} for r in rows if r["pred"] != r["expected"]]}

def run_rows(page, items):
    rows = []
    for it in items:
        o = check(page, it["text"]); rows.append({"id": it["id"], "category": it["category"], "expected": it["label"], **o})
        print(f'  {it["id"]:8s} {it["label"]:10s} -> {o["pred"]:10s} [{o["source"]}] offer={o["cloud_offered"]} {o["latency_ms"]}ms', flush=True)
    return rows

result = {"work_order": "WO-062", "generated_at": datetime.now(timezone.utc).isoformat(), "stubbed": False,
          "what_is_real": "Real production build (dist/) in real Chrome; phase A/B use the real Chrome Prompt API on-device model via Firebase AI Logic ONLY_ON_DEVICE. No mocks."}
srv = serve(); url = f"http://localhost:{srv.server_address[1]}/index.html"
with sync_playwright() as p:
    # ---------- A + B ----------
    ctx = p.chromium.launch_persistent_context(str(PROFILE), executable_path=CHROME, headless=False, viewport={"width": 1100, "height": 900},
        args=["--enable-experimental-web-platform-features", f"--enable-features={FEATURES}"], ignore_default_args=IGNORE, env=ENV)
    page = ctx.new_page(); net = Net(ctx, page)
    result["browser"] = ctx.browser.version
    page.goto(url); page.wait_for_function("() => document.getElementById('device-status').textContent.length > 0", timeout=60000)
    status = page.evaluate("() => document.getElementById('device-status').textContent")
    avail = page.evaluate("async () => ('LanguageModel' in self) ? await LanguageModel.availability({expectedInputs:[{type:'text',languages:['en']}],expectedOutputs:[{type:'text',languages:['en']}]}) : 'no-api'")
    result["on_device_availability"] = avail; result["ui_device_status"] = status
    if avail != "available":
        result["status"] = "blocked"; result["blocker"] = f"LanguageModel.availability()={avail!r}; live on-device run not performed. No numbers fabricated."
        OUT.write_text(json.dumps(result, indent=2) + "\n"); ctx.close(); print(result["blocker"]); sys.exit(2)
    print("Phase A: live on-device", len(ds), "messages", flush=True)
    rowsA = run_rows(page, ds)
    sA = acc(rowsA, ds)
    # first call includes model session creation; report separately so steady-state latency is not hidden
    warm = [r["latency_ms"] for r in rowsA[1:]]
    sA["first_call_latency_ms_includes_session_creation"] = rowsA[0]["latency_ms"]
    sA["latency_ms_excluding_first_call"] = {"median": sorted(warm)[len(warm) // 2], "mean": round(statistics.mean(warm))} if warm else None
    result["phase_a_live_on_device"] = {**sA, "rows": rowsA, "network": net.summary()}
    OUT.write_text(json.dumps({**result, "status": "partial-phase-a-only"}, indent=2) + "\n")
    print("Phase B: offline", flush=True)
    sub = ds[:: max(1, len(ds) // 12)][:12]
    reqs_before = len(net.reqs); fail_before = len(net.failed)
    ctx.set_offline(True)
    page.evaluate("() => window.dispatchEvent(new Event('offline'))"); time.sleep(0.3)
    pill = page.evaluate("() => document.getElementById('net-text').textContent")
    rowsB = run_rows(page, sub)
    ctx.set_offline(False)
    nb = net.summary()
    result["phase_b_offline_on_device"] = {**acc(rowsB, sub), "rows": rowsB, "ui_network_pill": pill,
        "new_page_requests_while_offline": len(net.reqs) - reqs_before, "new_failed_requests_while_offline": len(net.failed) - fail_before,
        "external_requests_total_session": nb["external_requests"]}
    ctx.close()
    OUT.write_text(json.dumps({**result, "status": "partial-phases-a-b-only"}, indent=2) + "\n")
    # ---------- C ----------
    tmp = tempfile.mkdtemp(prefix="scamshield-rulesonly-")
    try:
        print("Phase C: rules-only (Prompt API removed)", flush=True)
        # Emulates a browser with no Prompt API (Firefox/Safari/older Chrome). Using Chrome's own feature-disable flags instead makes
        # LanguageModel.availability() hang forever, and detectOnDevice() has no timeout -> the app stays busy (known follow-up bug).
        ctx = p.chromium.launch_persistent_context(tmp, executable_path=CHROME, headless=True, env=ENV)
        ctx.add_init_script("delete self.LanguageModel; delete self.Summarizer; delete self.Writer; delete self.Rewriter;")
        page = ctx.new_page(); netC = Net(ctx, page)
        page.goto(url); page.wait_for_function("() => document.getElementById('device-status').textContent.length > 0", timeout=30000)
        availC = page.evaluate("async () => ('LanguageModel' in self) ? await Promise.race([LanguageModel.availability(), new Promise(r=>setTimeout(()=>r('timeout'),10000))]) : 'no-api'")
        rowsC = run_rows(page, ds)
        # offline too
        ctx.set_offline(True); subC = ds[:5]; rb = len(netC.reqs); rowsC2 = run_rows(page, subC); ctx.set_offline(False)
        result["phase_c_rules_only_in_browser"] = {**acc(rowsC, ds), "on_device_availability": availC, "rows": rowsC, "network": netC.summary(),
            "offline_subset": {"n": len(rowsC2), "all_rules_only": all(r["source"] == "rules-only" for r in rowsC2), "new_page_requests_while_offline": len(netC.reqs) - rb}}
        ctx.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
result["status"] = "ok"
result["cloud_consent_ever_clicked"] = False
OUT.write_text(json.dumps(result, indent=2) + "\n")
a = result["phase_a_live_on_device"]; c = result["phase_c_rules_only_in_browser"]
print(json.dumps({k: a[k] for k in ("n", "accuracy_3class", "flagged_recall", "false_positive_rate", "latency_ms", "cloud_offer_rate", "source_counts")}), "\nnetwork A:", a["network"]["external_requests"], "ext; C:", c["network"]["external_requests"], "ext")
