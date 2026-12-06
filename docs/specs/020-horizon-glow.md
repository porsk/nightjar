# 020 Horizon glow

Status: done
Milestone: 0.7

## Why
On a phone the soft background glow ends in a hard line and scrolls away with the page. The owner picked variant A
("horizon", D-101): the glow is fixed to the bottom of the screen, just above the tab bar, like on desktop.

## Scope
In (mockup: `design/alkony/022-horizon.html`, variant A):
- The glow is the `.app::before` layer in `apps/web/src/styles.css`. Today it is an absolute box 380 px tall with the
  glow centred on its bottom edge, so half of it is cut off in a hard line, and it scrolls away. On desktop
  (`min-width: 900px`) it covers the whole page.
- On a phone it becomes `position: fixed`, without the fixed height. It sits at the bottom of the screen and ends at
  the top of the tab bar, with a smooth fade. Screens without a tab bar (the recorder, the writer, the entry page)
  let it reach the bottom edge. The desktop override only keeps its own gradient.

Out: other variants (B, C), changes to colours or to the desktop look.

## Acceptance criteria
- **AC-1** On a phone, the glow layer is `position: fixed`, its bottom edge is the top of the tab bar (the tab bar's
  own padding already includes the safe-area inset), and it stays where it is while the page scrolls. There is no hard
  edge in either theme.
- **AC-2** The recorder screen has the same fixed glow, reaching the bottom of the screen.
- **AC-3** The desktop glow looks the same as before (same gradient, covering the page).
- **AC-4** Text contrast over the glow still passes axe AA in both themes on Ma, the empty Idővonal and the recorder.
- **AC-5** On screens without a tab bar (intro, setup, login), the glow layer reaches the bottom of the screen.

## Test plan
| AC | Unit | UI | E2E | Notes |
|---|---|---|---|---|
| AC-1 | | | computed style of `.app::before`: `position: fixed`, bottom edge at the tab bar top, same values after scrolling | 390 wide, light and dark |
| AC-2 | | | the same check on the recorder, bottom edge at the viewport bottom | |
| AC-3 | | | computed style at 1280: fixed, covers the viewport | existing visual specs stay green |
| AC-4 | | | axe on the three screens at 390 and 1280, light and dark | |
| AC-5 | | | on `/intro` at 390, the `.app::before` bottom edge is the viewport bottom | |
