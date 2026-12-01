"""Browser end-to-end journey against running servers (API :8000, web :3000).

Signs up a fresh user, uploads a real log file, waits for the analysis, triages an incident,
generates a brief, checks the model card and settings, signs out, signs back in and confirms
the data persisted. Saves screenshots to assets/screenshots and fails on any console error.

Usage: python tests/e2e/journey.py [--web http://localhost:3000] [--no-screens]
"""

from __future__ import annotations

import argparse
import secrets
import sys
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = ROOT / "ai-engine" / "samples" / "hdfs_sample.log"
SHOTS = ROOT / "assets" / "screenshots"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--web", default="http://localhost:3000")
    ap.add_argument("--no-screens", action="store_true")
    args = ap.parse_args()
    SHOTS.mkdir(parents=True, exist_ok=True)
    # mailinator.com is a public test-inbox domain with real MX records, so it passes the DNS check.
    email = f"tracewise-e2e-{secrets.token_hex(4)}@mailinator.com"
    password = secrets.token_urlsafe(12) + "a7"
    errors: list[str] = []
    steps: list[tuple[str, float]] = []

    def shot(page, name: str, full: bool = False):
        if not args.no_screens:
            page.wait_for_timeout(1800)  # let entrance animations settle
            page.screenshot(path=SHOTS / f"{name}.jpg", full_page=full, quality=82)

    def step(name: str, t0: float):
        steps.append((name, round(time.time() - t0, 2)))
        print(f"  ok  {name} ({steps[-1][1]}s)", flush=True)

    expect.set_options(timeout=15_000)  # serverless cold starts on the live deployment
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        page = ctx.new_page()
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.on("pageerror", lambda e: errors.append(str(e)))

        t = time.time()
        page.goto(args.web)
        expect(page.get_by_role("heading", name="Find the incident in the noise.")).to_be_visible()
        shot(page, "01-landing-hero")
        page.locator("#results").scroll_into_view_if_needed()
        shot(page, "02-landing-results")
        page.locator("#how").scroll_into_view_if_needed()
        page.mouse.wheel(0, 500)
        shot(page, "03-landing-pipeline")
        step("landing renders", t)

        t = time.time()
        page.get_by_role("button", name="Try the live demo").first.click()
        page.wait_for_url("**/app")
        expect(page.get_by_text("You're in a live demo.")).to_be_visible(timeout=30_000)
        expect(page.get_by_role("heading", name="Needs attention")).to_be_visible()
        demo_incidents = page.locator("a[href^='/app/incidents/']")
        expect(demo_incidents.first).to_be_visible()
        demo_incidents.first.click()
        expect(page.get_by_role("heading", name="Session replay")).to_be_visible()
        page.get_by_role("button", name="Sign out").click()
        page.wait_for_url("**/login")
        page.goto(args.web)
        step("live demo: one click from the landing page to a working workspace", t)

        t = time.time()
        page.get_by_role("link", name="Get started").first.click()
        page.get_by_role("button", name="Create account").click(force=True)  # aria-disabled, still clickable: reveals errors
        expect(page.get_by_text("Enter your name")).to_be_visible()
        page.get_by_label("Email").fill("someone@gmial.com")
        page.get_by_label("Name").click()
        expect(page.get_by_text("Did you mean")).to_be_visible()
        page.get_by_label("Email").fill("someone@example.com")
        page.get_by_label("Name").click()
        expect(page.get_by_text("does not accept email")).to_be_visible(timeout=10_000)
        page.get_by_label("Password", exact=True).fill("abc")
        expect(page.get_by_label("Password requirements")).to_be_visible()
        step("signup validation: required, typo hint, DNS check, password rules", t)

        t = time.time()
        page.get_by_label("Name").fill("E2E Engineer")
        page.get_by_label("Email").fill(email)
        page.get_by_label("Password", exact=True).fill(password)
        page.get_by_label("Name").click()
        expect(page.get_by_label("Domain accepts email")).to_be_visible(timeout=10_000)
        page.get_by_role("button", name="Create account").click()
        expect(page).to_have_url(f"{args.web}/app")
        expect(page.get_by_text("Nothing analyzed yet")).to_be_visible()
        step("sign up -> empty workspace", t)

        t = time.time()
        page.locator("input[type=file]").set_input_files(str(SAMPLE))
        page.wait_for_url("**/app/analyses/*")
        expect(page.get_by_role("heading", name="Incidents")).to_be_visible(timeout=30_000)
        shot(page, "04-analysis-dashboard")
        incidents = page.locator("a[href^='/app/incidents/']")
        assert incidents.count() > 0, "expected incidents in the sample"
        step(f"upload real file -> {incidents.count()} incidents", t)

        t = time.time()
        total = incidents.count()
        high = incidents.filter(has=page.get_by_text("high", exact=True)).count()
        page.get_by_role("tab", name="high").click()
        expect(incidents).to_have_count(high)  # waits out the exit animation
        page.get_by_role("tab", name="all").click()
        expect(incidents).to_have_count(total)
        step(f"severity filter (high: {high})", t)

        t = time.time()
        incidents.first.click()
        expect(page.get_by_role("heading", name="Session replay")).to_be_visible()
        page.get_by_role("button", name="Real incident").click()
        page.get_by_role("tab", name="acknowledged").click()
        page.get_by_role("button", name="Generate").click()
        expect(page.get_by_text("Likely cause")).to_be_visible(timeout=120_000)
        source = page.locator("text=/llm:|^rules$/").first.inner_text()
        shot(page, "05-incident-triage")
        step(f"incident triage + brief ({source})", t)

        t = time.time()
        page.goto(f"{args.web}/app/model")
        expect(page.get_by_text("Precision-recall on the held-out test period")).to_be_visible()
        shot(page, "06-model-card")
        page.goto(f"{args.web}/app/settings")
        expect(page.get_by_role("main").get_by_text(email)).to_be_visible()
        shot(page, "07-settings")
        step("model card + settings", t)

        t = time.time()
        page.goto(f"{args.web}/app")
        expect(page.get_by_text("Measured triage precision")).to_be_visible()
        shot(page, "08-overview")
        page.get_by_role("button", name="Sign out").click()
        expect(page).to_have_url(f"{args.web}/login")
        page.goto(f"{args.web}/app")
        expect(page).to_have_url(f"{args.web}/login")
        page.get_by_label("Email").fill(email)
        page.get_by_label("Password", exact=True).fill("definitely-wrong1")
        page.get_by_role("button", name="Sign in").click()
        expect(page.get_by_text("Wrong email or password")).to_be_visible()
        page.get_by_label("Password", exact=True).fill(password)
        # Simulate the live incident: the first login request's connection drops; the client must retry.
        dropped = []

        def drop_once(route):
            if route.request.method == "POST" and not dropped:
                dropped.append(1)
                return route.abort("timedout")
            return route.continue_()

        page.route("**/api/auth/login", drop_once)
        page.get_by_role("button", name="Sign in").click()
        expect(page.locator("a[href^='/app/analyses/']").first).to_be_visible()
        assert dropped, "the dropped-connection simulation never triggered"
        page.unroute("**/api/auth/login")
        step("sign out, guard, bad login, sign in through a dropped connection, data persisted", t)

        t = time.time()
        mobile = browser.new_context(
            viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True
        )
        m = mobile.new_page()
        m.on("pageerror", lambda e: errors.append(str(e)))
        m.goto(args.web)
        expect(m.get_by_role("button", name="Try the live demo").first).to_be_visible()
        shot(m, "09-mobile-landing")
        step("mobile landing", t)
        browser.close()

    # Deliberate: one 401 from the wrong-password step, one timeout from the simulated dropped connection.
    expected = [e for e in errors if "status of 401" in e][:1] + [e for e in errors if "ERR_TIMED_OUT" in e][:1]
    real_errors = [e for e in errors if "favicon" not in e and e not in expected]
    if real_errors:
        print("console errors:", *real_errors, sep="\n  ")
        return 1
    print(f"e2e passed: {len(steps)} steps, 0 console errors")
    return 0


if __name__ == "__main__":
    sys.exit(main())
