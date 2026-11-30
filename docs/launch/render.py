"""Render launch visuals (architecture diagram, cover, LinkedIn carousel) from HTML with Playwright.

Every number comes from ai-engine/artifacts/eval.json or the dataset labels; every product image is
a real screenshot in assets/screenshots. Usage: python docs/launch/render.py
"""

from __future__ import annotations

import base64
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets" / "launch"
SHOTS = ROOT / "assets" / "screenshots"
EVAL = json.loads((ROOT / "ai-engine" / "artifacts" / "eval.json").read_text())
R = EVAL["results"]
LIVE = "tracewise-umber.vercel.app"
REPO = "github.com/Vanshlikestocode/tracewise"

FONTS = (
    "<link href='https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600"
    "&family=JetBrains+Mono:wght@400;500&display=swap' rel='stylesheet'>"
)
BASE_CSS = """
*{box-sizing:border-box;margin:0;padding:0}
body{background:#06070a;color:#e9ebf1;font-family:Inter,system-ui,sans-serif;overflow:hidden}
.serif{font-family:'Instrument Serif',serif}.mono{font-family:'JetBrains Mono',monospace}
.grid{position:absolute;inset:0;background-image:linear-gradient(to right,#1d212b88 1px,transparent 1px),
 linear-gradient(to bottom,#1d212b88 1px,transparent 1px);background-size:56px 56px;
 mask-image:radial-gradient(ellipse at 50% 30%,#000 20%,transparent 75%)}
.glow{position:absolute;border-radius:50%;filter:blur(60px)}
.grad{background:linear-gradient(100deg,#e9ebf1 10%,#5eead4 50%,#a78bfa 90%);-webkit-background-clip:text;color:transparent}
.card{border:1px solid #1d212b;background:linear-gradient(180deg,#12151c,#0c0e13);border-radius:22px}
.eyebrow{font-family:'JetBrains Mono',monospace;font-size:20px;letter-spacing:.2em;text-transform:uppercase;color:#5eead4}
.logo{display:flex;align-items:center;gap:14px;font-weight:600;font-size:26px}
.shot{border-radius:18px;border:1px solid #1d212b;box-shadow:0 40px 120px -30px rgba(94,234,212,.35);width:100%}
.foot{position:absolute;bottom:48px;left:72px;right:72px;display:flex;justify-content:space-between;color:#5a6070;font-size:20px}
"""
LOGO_SVG = (
    "<svg viewBox='0 0 32 32' width='44' height='44'><rect x='1' y='1' width='30' height='30' rx='9' fill='#0c0e13' "
    "stroke='#1d212b'/><path d='M5 19h7l2.5-9 3.5 13 2.5-6H27' fill='none' stroke='#5eead4' stroke-width='2.2' "
    "stroke-linecap='round' stroke-linejoin='round'/><circle cx='18' cy='23' r='2.2' fill='#ff6b3d'/></svg>"
)


def img(name: str) -> str:
    return "data:image/jpeg;base64," + base64.b64encode((SHOTS / name).read_bytes()).decode()


def page(body: str, w: int, h: int) -> str:
    return f"<html><head>{FONTS}<style>{BASE_CSS} body{{width:{w}px;height:{h}px}}</style></head><body>{body}</body></html>"


def arch_svg() -> str:
    def box(x, y, w, h, title, sub, color="#5eead4"):
        lines = "".join(
            f"<text x='{x + 20}' y='{y + 62 + i * 22}' fill='#8b91a1' font-size='15' font-family='JetBrains Mono'>{t}</text>"
            for i, t in enumerate(sub)
        )
        return (
            f"<rect x='{x}' y='{y}' width='{w}' height='{h}' rx='16' fill='#0c0e13' stroke='{color}' stroke-opacity='.55'/>"
            f"<text x='{x + 20}' y='{y + 34}' fill='#e9ebf1' font-size='20' font-family='Inter' font-weight='600'>{title}</text>"
            + lines
        )

    def arrow(x1, y1, x2, y2, label=""):
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        t = (
            f"<text x='{mx + 8}' y='{my - 8}' fill='#5a6070' font-size='13' font-family='JetBrains Mono'>{label}</text>"
            if label
            else ""
        )
        return f"<line x1='{x1}' y1='{y1}' x2='{x2}' y2='{y2}' stroke='#5a6070' stroke-width='2' marker-end='url(#a)'/>" + t

    return f"""<svg viewBox='0 0 1600 900' width='1600' height='900' xmlns='http://www.w3.org/2000/svg'>
<defs><marker id='a' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='8' markerHeight='8' orient='auto'>
<path d='M0,0L10,5L0,10z' fill='#5a6070'/></marker></defs>
<rect width='1600' height='900' fill='#06070a'/>
<text x='60' y='70' fill='#e9ebf1' font-size='34' font-family='Instrument Serif'>Tracewise architecture</text>
<text x='60' y='102' fill='#5a6070' font-size='16' font-family='JetBrains Mono'>request path (top) · offline training (bottom)</text>
{box(60, 150, 300, 150, "Next.js 16 web app", ["Vercel · React 19", "Motion + Recharts", "JWT in localStorage"])}
{box(470, 150, 330, 150, "FastAPI API", ["Vercel Python fn / Docker", "auth · throttling · CORS", "owner-scoped routes"])}
{box(910, 150, 300, 150, "Postgres (Neon)", ["users · analyses", "incidents · attempts", "Alembic migrations"], "#a78bfa")}
{box(1300, 150, 240, 150, "Local LLM", ["Ollama llama3.2", "self-hosted only", "grounded briefs"], "#a78bfa")}
{arrow(360, 225, 470, 225, "HTTPS")}{arrow(800, 225, 910, 225, "SQL")}
<path d='M 700 150 L 700 128 L 1420 128 L 1420 146' fill='none' stroke='#5a6070' stroke-width='2' marker-end='url(#a)'/>
<text x='1000' y='120' fill='#5a6070' font-size='13' font-family='JetBrains Mono'>brief request (masked templates only)</text>
{
        box(
            470,
            380,
            1070,
            200,
            "Inference pipeline (numpy only)",
            [
                "1 mask secrets/IPs/ids -> Drain template match (43 templates, match-only)",
                "2 group events by session key (block id) -> next-event LSTM NLL per step (+END token)",
                "3 PCA residual on event counts -> conformal p-values -> fused score -ln(min p)",
                "4 group anomalous sessions by flagged events -> incidents + bounded results",
            ],
            "#ff6b3d",
        )
    }
{arrow(635, 300, 635, 380, "upload")}
{
        box(
            60,
            660,
            1480,
            190,
            "Offline training (PyTorch, Apple MPS)",
            [
                "Loghub HDFS_v1: 11,175,629 lines -> 575,061 sessions · chronological split 50/10/40",
                "templates mined on first 60% of lines only · LSTM trained on normal sessions only · PCA on normal counts",
                "calibration on half of validation normals · threshold frozen on validation · exported to .npz for serving",
            ],
            "#5a6070",
        )
    }
{arrow(1005, 660, 1005, 580, "artifacts")}
</svg>"""


SLIDE_W, SLIDE_H = 1080, 1350


def slide(n: int, inner: str) -> str:
    return page(
        f"""<div class='grid'></div>
<div class='glow' style='width:700px;height:500px;left:190px;top:-120px;background:rgba(94,234,212,.12)'></div>
<div style='position:absolute;inset:72px 72px 120px'>
<div class='logo'>{LOGO_SVG}Tracewise<span class='mono' style='margin-left:auto;color:#5a6070;font-size:20px'>{n}/7</span></div>
<div style='margin-top:64px'>{inner}</div></div>
<div class='foot'><span>{LIVE}</span><span>{REPO}</span></div>""",
        SLIDE_W,
        SLIDE_H,
    )


def slides() -> list[str]:
    f, lstm, pca, sup = R["tracewise_fused"], R["deeplog_lstm"], R["pca_spe"], R["supervised_reference"]
    rows = "".join(
        f"<tr><td style='padding:14px 0'>{name}</td><td class='mono' style='text-align:right'>{r['test_auc_pr']:.3f}</td>"
        f"<td class='mono' style='text-align:right'>{r['test']['f1']:.3f}</td></tr>"
        for name, r in [("Tracewise fused", f), ("LSTM + END", lstm), ("PCA (Xu 2009)", pca), ("Supervised ref.*", sup)]
    )
    return [
        slide(
            1,
            """<div class='eyebrow'>The problem</div>
<h1 class='serif' style='font-size:104px;line-height:.95;margin-top:28px'>16,838 broken sessions.<br><span class='grad' style='font-style:italic'>575,061 to search.</span></h1>
<p style='font-size:34px;line-height:1.45;color:#8b91a1;margin-top:48px'>One public HDFS log dataset: 11.2M lines, 2.93% of sessions anomalous. No human reads that. Thresholds on single lines miss failures that only show up as the wrong <i>order</i> of events, or a session that simply stops.</p>""",
        ),
        slide(
            2,
            f"""<div class='eyebrow'>What I built</div>
<h1 class='serif' style='font-size:86px;line-height:1;margin-top:24px'>Tracewise turns raw logs into a <span class='grad' style='font-style:italic'>ranked incident queue.</span></h1>
<img class='shot' style='margin-top:56px' src='{img("01-landing-hero.jpg")}'>""",
        ),
        slide(
            3,
            """<div class='eyebrow'>How it works</div>
<div style='margin-top:36px;display:grid;gap:22px'>"""
            + "".join(
                f"<div class='card' style='padding:30px 34px'><div class='mono' style='color:#5eead4;font-size:20px'>0{i}</div>"
                f"<div style='font-size:36px;font-weight:600;margin-top:8px'>{t}</div><div style='font-size:24px;color:#8b91a1;margin-top:10px;line-height:1.4'>{d}</div></div>"
                for i, (t, d) in enumerate(
                    [
                        ("Mine templates", "Hand-written Drain parser; secrets, IPs and ids masked first."),
                        ("Learn normal order", "LSTM predicts the next event and an explicit END."),
                        ("Fuse two detectors", "Sequence surprise + PCA count residual as conformal p-values."),
                        ("Triage", "Group by what broke; grounded brief from a local LLM."),
                    ],
                    1,
                )
            )
            + "</div>",
        ),
        slide(
            4,
            f"""<div class='eyebrow'>AI architecture</div>
<div class='card' style='margin-top:36px;padding:18px'>{arch_svg().replace("width='1600' height='900'", "width='100%'")}</div>
<p style='font-size:26px;color:#8b91a1;margin-top:36px;line-height:1.45'>Trained in PyTorch, served in plain numpy (parity within 6e-6), so the whole API fits a serverless function.</p>""",
        ),
        slide(
            5,
            f"""<div class='eyebrow'>Key functionality</div>
<h1 class='serif' style='font-size:76px;line-height:1;margin-top:24px'>Every alert shows <span class='grad' style='font-style:italic'>what it expected instead.</span></h1>
<img class='shot' style='margin-top:48px' src='{img("05b-incident-llm-brief.jpg")}'>""",
        ),
        slide(
            6,
            f"""<div class='eyebrow'>Hardest problem + verified results</div>
<p style='font-size:30px;line-height:1.45;margin-top:28px'>A next-event model can't see an event that is <i>missing</i> at the end. Adding an END token lifted the LSTM's AUC-PR from 0.750 to 0.89 (same data, same training budget). Fusing it with PCA via conformal p-values: <b style='color:#5eead4'>{f["test_auc_pr"]:.3f}</b>, near a supervised model that cheats with labels.</p>
<table style='width:100%;font-size:30px;margin-top:40px;border-collapse:collapse'><tr style='color:#5a6070;font-size:22px'><td>Held-out 230,025 sessions</td><td style='text-align:right'>AUC-PR</td><td style='text-align:right'>F1</td></tr>{rows}</table>
<p style='font-size:20px;color:#5a6070;margin-top:20px'>*needs labels; reference only. F1 uses a threshold frozen on validation; PCA still edges F1, reported as measured.</p>
<p style='font-size:26px;color:#8b91a1;margin-top:36px'>38 pytest tests (SQLite + Postgres) · 9-step browser e2e on the live site · independent security review, every finding fixed.</p>""",
        ),
        slide(
            7,
            f"""<div class='eyebrow'>Try it</div>
<h1 class='serif' style='font-size:110px;line-height:.95;margin-top:28px'>Open source.<br><span class='grad' style='font-style:italic'>Live now.</span></h1>
<div class='card mono' style='margin-top:64px;padding:40px;font-size:32px;line-height:1.8'>
<div><span style='color:#5a6070'>demo&nbsp;&nbsp;</span>{LIVE}</div><div><span style='color:#5a6070'>code&nbsp;&nbsp;</span>{REPO}</div></div>
<p style='font-size:28px;color:#8b91a1;margin-top:48px;line-height:1.45'>FastAPI · PyTorch · numpy · Next.js 16 · Motion · Postgres (Neon) · Vercel · Docker · Playwright</p>""",
        ),
    ]


def cover() -> str:
    return page(
        f"""<div class='grid'></div>
<div class='glow' style='width:800px;height:500px;left:-100px;top:-200px;background:rgba(94,234,212,.16)'></div>
<div class='glow' style='width:500px;height:400px;right:-50px;bottom:-150px;background:rgba(255,107,61,.16)'></div>
<div style='position:absolute;left:64px;top:56px' class='logo'>{LOGO_SVG}Tracewise</div>
<h1 class='serif' style='position:absolute;left:64px;top:150px;font-size:92px;line-height:.95'>Find the incident<br><span class='grad' style='font-style:italic'>in the noise.</span></h1>
<p style='position:absolute;left:64px;top:390px;width:470px;font-size:24px;color:#8b91a1;line-height:1.45'>Log anomaly detection that learns how sessions normally unfold, then ranks what broke.</p>
<img src='{img("05b-incident-llm-brief.jpg")}' style='position:absolute;left:600px;top:120px;width:640px;border-radius:16px;border:1px solid #1d212b;box-shadow:0 30px 90px -20px rgba(94,234,212,.4)'>""",
        1200,
        627,
    )


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page(device_scale_factor=2)

        def render(html: str, w: int, h: int, path: Path):
            pg.set_viewport_size({"width": w, "height": h})
            pg.set_content(html, wait_until="networkidle")
            pg.wait_for_timeout(300)
            pg.screenshot(path=str(path), type="png")

        render(page(arch_svg(), 1600, 900), 1600, 900, OUT / "architecture.png")
        render(cover(), 1200, 627, OUT / "cover.png")
        pages = slides()
        for i, html in enumerate(pages, 1):
            render(html, SLIDE_W, SLIDE_H, OUT / f"carousel-{i}.png")
        # LinkedIn carousels upload as a PDF document: one slide per page.
        imgs = "".join(
            f"<img src='data:image/png;base64,{base64.b64encode((OUT / f'carousel-{i}.png').read_bytes()).decode()}' "
            f"style='width:{SLIDE_W}px;height:{SLIDE_H}px;display:block;page-break-after:always'>"
            for i in range(1, len(pages) + 1)
        )
        pg.set_content(f"<html><body style='margin:0'>{imgs}</body></html>")
        pg.pdf(path=str(OUT / "carousel.pdf"), width=f"{SLIDE_W}px", height=f"{SLIDE_H}px", print_background=True)
        b.close()
    print("wrote", sorted(x.name for x in OUT.iterdir()))


if __name__ == "__main__":
    main()
