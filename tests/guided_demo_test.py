"""Run against a local or deployed Stilltrace URL; verify the guided demo is image-only."""
import sys
from time import monotonic
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    page = browser.new_page()
    videos = []
    page.on('request', lambda req: videos.append(req.url) if '.mp4' in req.url else None)
    page.add_init_script('''window.workerCalls = 0;
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(...args) { window.workerCalls++; return send.apply(this,args); };''')
    page.goto(sys.argv[1]); start = monotonic()
    page.locator('#sample2').click()
    expect(page.locator('#search-deck .video-card')).to_have_count(5)
    expect(page.locator('#state-badge')).to_have_text('DEMO MATCH')
    expect(page.locator('#search-deck')).to_be_hidden()
    print(f'Reveal complete in {monotonic()-start:.1f}s')
    assert not videos and page.evaluate('window.workerCalls') == 0
    page.locator('#open-original').click(); expect(page.locator('#player')).to_be_visible()
    page.wait_for_timeout(800)
    assert videos and all(url.endswith('/CAM_0034.mp4') for url in videos)
    assert page.locator('#original').evaluate('v => !v.paused && v.currentTime >= 1.5')
    browser.close(); print('PASS: no indexing or video requests until Play; only the matching clip loaded.')
