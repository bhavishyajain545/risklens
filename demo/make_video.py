"""Build the demo video: the builder's own recorded voice over a real browser session on the local web UI.

    npm run web:build && npx vite preview web --port 4173 --strictPort --host 127.0.0.1   (keep running)
    put one recording per scene in demo/voice/ (intro.m4a, load.m4a, ...; m4a, mp3, wav, ogg or aac)
    python demo/make_video.py            voice + record + build -> demo/out/risklens-demo.mp4

Needs: pip install playwright, ffmpeg on PATH, Microsoft Edge (or set DEMO_CHANNEL=chrome).
The buildathon makes AI voiceovers ineligible, so there is no text-to-speech step. The text in SCENES is the script to read.
The Nexus scene is added only once real Nexus work exists (see NEXUS.md).
"""
import html, json, os, struct, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
VOICE, AUDIO, RAW, OUT = HERE / "voice", HERE / "audio", HERE / "raw", HERE / "out"
VOICE_TYPES = (".m4a", ".mp3", ".wav", ".ogg", ".aac")
SIZE = {"width": 1280, "height": 720}
URL = os.environ.get("DEMO_URL", "http://127.0.0.1:4173/")
GAP = 0.7


def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", **kw)
    if r.returncode != 0:
        raise SystemExit(f"command failed: {' '.join(map(str, cmd))}\n{r.stderr[-1500:]}")
    return r.stdout


def duration(path):
    return float(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)]).strip())


def smooth_scroll(page, selector, block="center"):
    page.evaluate("([s, b]) => document.querySelector(s)?.scrollIntoView({behavior: 'smooth', block: b})", [selector, block])
    page.wait_for_timeout(900)


def intro(page, need):
    page.goto(URL)
    page.wait_for_timeout(1200)


def load_plan(page, need):
    page.wait_for_timeout(int(need * 1000 * 0.38))
    page.get_by_test_id("load-example").hover()
    page.wait_for_timeout(500)
    page.get_by_test_id("load-example").click()


def evidence(page, need):
    first = page.get_by_test_id("finding").first
    smooth_scroll(page, '[data-testid="finding"]', "start")
    page.wait_for_timeout(int(need * 1000 * 0.3))
    ev = first.get_by_test_id("evidence").filter(has_text="replace_paths")
    ev.get_by_role("button").click()
    page.wait_for_timeout(int(need * 1000 * 0.25))
    first.get_by_test_id("verified").first.hover()


def compared(page, need):
    page.get_by_test_id("finding").first.get_by_role("button").first.click()
    for rule, frac in (("TF-PUBLIC-INGRESS", 0.42), ("TF-IAM-WIDENED", 0.3)):
        card = page.locator(f'[data-rule="{rule}"]').first
        card.scroll_into_view_if_needed()
        card.get_by_role("button").first.click()
        smooth_scroll(page, f'[data-rule="{rule}"]')
        if rule == "TF-IAM-WIDENED":
            card.get_by_test_id("evidence").last.get_by_role("button").click()
            smooth_scroll(page, f'[data-rule="{rule}"]')
        page.wait_for_timeout(int(need * 1000 * frac))


def blast(page, need):
    smooth_scroll(page, '[data-testid="blast-graph"]')
    page.wait_for_timeout(int(need * 1000 * 0.45))
    smooth_scroll(page, '[data-testid="cost-table"]')


def k8s(page, need):
    page.evaluate("window.scrollTo({top: 0, behavior: 'smooth'})")
    page.wait_for_timeout(900)
    page.get_by_test_id("tab-kubernetes").click()
    page.wait_for_timeout(700)
    page.get_by_test_id("load-example").click()
    page.wait_for_timeout(int(need * 1000 * 0.3))
    card = page.locator('[data-rule="K8S-DELETE-STATEFUL"]')
    card.get_by_role("button").first.click()
    smooth_scroll(page, '[data-rule="K8S-DELETE-STATEFUL"]')
    card.get_by_test_id("evidence").last.get_by_role("button").click()


def cli(page, need):
    def out(args):
        return run(["node", "dist/cli.js", *args], cwd=ROOT, env={**os.environ, "NO_COLOR": "1"})
    gated = subprocess.run(["node", "dist/cli.js", "plan", "examples/terraform/shop/plan.json", "--fail-on", "critical"], cwd=ROOT,
                           capture_output=True, text=True, encoding="utf-8", env={**os.environ, "NO_COLOR": "1"})
    head = "\n".join(gated.stdout.split("\n")[:22])
    verify = out(["verify", "examples/terraform/shop/review.json", "--plan", "examples/terraform/shop/plan.json"])
    body = (f"<span class=p>$</span> risklens plan plan.json --fail-on critical\n{html.escape(head)}\n   ...\n\n"
            f"<span class=p>$</span> echo $?\n{gated.returncode}\n\n<span class=p>$</span> risklens verify review.json --plan plan.json\n{html.escape(verify)}")
    page.set_content(f"""<body style="margin:0;background:#0a0c10;color:#d7dce8;font:13px/1.45 'Cascadia Code',Consolas,monospace">
      <style>.p{{color:#f59e0b}}</style>
      <div style="padding:14px 28px;background:#151923;color:#8b93a8;font:13px system-ui">Terminal: real output of the commands shown, captured when this video was recorded</div>
      <pre style="margin:0;padding:22px 28px;white-space:pre-wrap">{body}</pre></body>""")


def outro(page, need):
    page.goto(URL)
    page.wait_for_timeout(600)
    page.get_by_test_id("load-example").click()


SCENES = [
    ("intro", intro, "Infrastructure pull requests hide their worst changes in plain sight. A one line diff that turns on encryption looks harmless. "
     "The Terraform plan for it destroys the production database. Risk Lens is for the person who has to approve that change."),
    ("load", load_plan, "This is a real plan, produced by Terraform for a seventeen resource stack. One click, and it is reviewed right here in the browser. "
     "Nothing is uploaded. The verdict is block: five critical findings, ranked."),
    ("evidence", evidence, "First: the orders database will be destroyed and recreated empty. And here is the proof. Each line is a pointer into the plan, "
     "with the value found there. Replacement is forced by storage encrypted, and no final snapshot will be taken. "
     "Every citation is resolved against the input again before it is shown. That is what the green ticks mean."),
    ("compared", compared, "Findings are about what is new. Port four four three was already open, so it stays quiet. Postgres and S S H opened to the whole internet are new, "
     "so they are critical. And the I A M policy went from two actions on one bucket, to S three star on everything."),
    ("blast", blast, "Replacing a subnet is never one change. The plan's own reference graph shows four resources hanging off it. "
     "Then the bill: about seventeen hundred dollars more each month, with every size cited and the assumptions written down."),
    ("k8s", k8s, "Kubernetes manifests work the same way. Before and after go in. A privileged container, a cluster admin binding and a removed network policy come out. "
     "So does a volume claim that was deleted while a deployment still mounts it, with the file line that proves it."),
    ("cli", cli, "The same engine is a command line tool for continuous integration. It can write the review as a pull request comment and fail the build on critical findings. "
     "A verify command checks a saved review against the plan it claims to describe."),
    ("outro", outro, "Risk Lens is a rule engine, not an oracle, and it says so. It is open source under the M I T licence, with a live demo linked from the repository."),
]


def quietest(path, window=0.4):
    """Start of the quietest stretch of a recording: background noise with no speech, used as the noise sample."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-af", "highpass=f=90", "-f", "s16le", "-ac", "1", "-ar", "8000", "-"],
                         capture_output=True, check=True).stdout
    step = 400
    samples = struct.unpack(f"<{len(raw) // 2}h", raw)
    energy = [sum(x * x for x in samples[i:i + step]) for i in range(0, len(samples) - step, step)]
    n = int(window * 8000 / step)
    return min(range(len(energy) - n), key=lambda i: max(energy[i:i + n])) * step / 8000


def voice():
    """Remove steady background noise and the silence around each recording, even out the loudness, and note the lengths."""
    found = {sid: next((f for f in sorted(VOICE.glob(f"{sid}.*")) if f.suffix.lower() in VOICE_TYPES), None) for sid, _, _ in SCENES}
    missing = [sid for sid, f in found.items() if f is None]
    if missing:
        raise SystemExit(f"no recording in {VOICE} for: {', '.join(missing)}")
    AUDIO.mkdir(exist_ok=True)
    trim = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1"
    durations = {}
    for sid, src in found.items():
        path = AUDIO / f"{sid}.mp3"
        at = quietest(src)
        # play the noise sample first so the denoiser learns it, then cut that lead-in off again
        graph = (f"[0:a]aresample=48000,highpass=f=90,asplit=2[x][y];[x]atrim={at}:{at + 0.4},asetpts=N/SR/TB,aloop=loop=3:size=19200[n];"
                 f"[n][y]concat=n=2:v=0:a=1,asendcmd=c='0.1 afftdn sn start;1.4 afftdn sn stop',afftdn=nr=24:nf=-20:gs=8,"
                 f"atrim=start=1.6,asetpts=N/SR/TB,{trim},areverse,{trim},areverse,loudnorm=I=-16:TP=-1.5:LRA=11[out]")
        run(["ffmpeg", "-y", "-i", str(src), "-filter_complex", graph, "-map", "[out]",
             "-ar", "48000", "-ac", "1", "-b:a", "160k", str(path)])
        durations[sid] = round(duration(path), 2)
        print(f"{sid:<10} {durations[sid]:>6.2f}s")
    (AUDIO / "durations.json").write_text(json.dumps(durations, indent=2))
    print(f"total {sum(durations.values()) + GAP * len(SCENES):.1f}s")


def record():
    from playwright.sync_api import sync_playwright
    durations = json.loads((AUDIO / "durations.json").read_text())
    RAW.mkdir(exist_ok=True)
    for old in RAW.glob("*.webm"):
        old.unlink()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=os.environ.get("DEMO_CHANNEL", "msedge"))
        context = browser.new_context(viewport=SIZE, record_video_dir=str(RAW), record_video_size=SIZE, device_scale_factor=1)
        page = context.new_page()
        started = time.time()
        timeline = []
        for sid, act, _ in SCENES:
            start = time.time() - started
            act(page, durations[sid])
            used = time.time() - started - start
            if used < durations[sid] + GAP:
                page.wait_for_timeout(int((durations[sid] + GAP - used) * 1000))
            timeline.append({"id": sid, "start": round(start, 2)})
            print(f"scene {sid} at {start:.1f}s, took {time.time() - started - start:.1f}s")
        page.wait_for_timeout(1200)
        video = page.video
        context.close()
        browser.close()
        path = Path(video.path())
    (HERE / "timeline.json").write_text(json.dumps({"video": str(path), "scenes": timeline}, indent=2))


def build():
    data = json.loads((HERE / "timeline.json").read_text())
    OUT.mkdir(exist_ok=True)
    cmd = ["ffmpeg", "-y", "-i", data["video"]]
    filters = []
    for i, s in enumerate(data["scenes"]):
        cmd += ["-i", str(AUDIO / f"{s['id']}.mp3")]
        ms = int(s["start"] * 1000) + 250
        filters.append(f"[{i + 1}:a]adelay={ms}|{ms}[a{i}]")
    mix = "".join(f"[a{i}]" for i in range(len(data["scenes"])))
    filters.append(f"{mix}amix=inputs={len(data['scenes'])}:normalize=0[aout]")
    out = OUT / "risklens-demo.mp4"
    cmd += ["-filter_complex", ";".join(filters), "-map", "0:v", "-map", "[aout]", "-c:v", "libx264", "-preset", "medium", "-crf", "20",
            "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(out)]
    run(cmd)
    print(f"wrote {out} ({duration(out):.1f}s, {out.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    step = sys.argv[1] if len(sys.argv) > 1 else "all"
    if step in ("voice", "all"):
        voice()
    if step in ("record", "all"):
        record()
    if step in ("build", "all"):
        build()
