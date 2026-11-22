#!/usr/bin/env python3
"""Availability probe: can local Chrome run the Prompt API (Gemma/Gemini Nano) right now? Prints JSON; fabricates nothing."""
import json, os, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

PROFILE = Path.home() / ".cache" / "clauseguard-chrome-nano-profile"  # profile holding the manually installed on-device component
FEATURES = ("OptimizationGuideOnDeviceModel:BypassPerfRequirement/true,OptimizationGuideManifestBroker,OnDeviceModelSpeculativeDecoding,"
            "AIApiFoundationalModel:model_version/v4,AIPromptAPIParams,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput,"
            "AISummarizationAPI,AIWriterAPI,AIRewriterAPI,OptimizationHints")
# Playwright's default --disable-features=...OptimizationHints... must NOT be passed (breaks the on-device model on Chrome 158).
IGNORE = ["--disable-component-update", "--disable-background-networking", "--disable-component-extensions-with-background-pages",
          "--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,DialMediaRouteProvider,GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,BlockOriginHeaderModificationOnRedirect,Translate,AutoDeElevate,OptimizationHints,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion"]
drop = {"GSETTINGS_SCHEMA_DIR","GIO_MODULE_DIR","GTK_PATH","GTK_EXE_PREFIX","GTK_IM_MODULE_FILE","GDK_PIXBUF_MODULE_FILE","GDK_PIXBUF_MODULEDIR","LOCPATH"}
env = {k: v for k, v in os.environ.items() if not k.startswith("SNAP") and k not in drop}
env["XDG_DATA_DIRS"] = "/usr/local/share:/usr/share"
out = {}
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(str(PROFILE), executable_path="/usr/bin/google-chrome", headless=False,
        args=["--enable-experimental-web-platform-features", f"--enable-features={FEATURES}"], ignore_default_args=IGNORE, env=env)
    page = ctx.new_page()
    import threading, http.server, functools
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parents[2] / "dist")))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    page.goto(f"http://localhost:{srv.server_address[1]}/index.html")
    out["version"] = ctx.browser.version
    try:
        out["availability"] = page.evaluate("async()=>('LanguageModel' in self)? await Promise.race([LanguageModel.availability({expectedInputs:[{type:'text',languages:['en']}],expectedOutputs:[{type:'text',languages:['en']}]}), new Promise(r=>setTimeout(()=>r('timeout-30s'),30000))]) : 'no-LanguageModel-api'")
    except Exception as e:
        out["availability"] = f"error: {e}"
    ctx.close()
print(json.dumps(out))
