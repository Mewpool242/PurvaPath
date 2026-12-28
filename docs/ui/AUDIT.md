# Step 0 UI/UX Audit — Baseline Application

Baseline screenshots captured at `1440x900` desktop and `390x844` mobile before the light-theme overhaul:
- `before_command_centre.png` — Missions & Planner + Command Map
- `before_what_if.png` — Disruptions & ML (What-If / Simulator)
- `before_road_intelligence.png` — Network Schematic + ML Predictor
- `before_mobile_driver.png` — 390x844 Mobile Driver View

## Specific Problems Identified

1. **Clutter & Excessive Chrome Height**:
   - The top header wraps onto 2 rows (~77px), stacked above a prototype banner (52px) and a 7-card KPI strip (75px), stealing ~205px (~23%) of the 900px desktop viewport before the workspace even begins.
   - Four distinct workflows (Scenarios, Manual Disruption, Simulator Settings, ML Predictor) stack vertically in a single 409px column, pushing Simulator & ML controls 1,300px+ below the fold.
   - The `EMERGENCY MODE ACTIVE` pill remains visible in the header even when Emergency Mode is OFF due to CSS `.status-pill` display rules overriding the `[hidden]` attribute.

2. **Undersized Touch Targets & Form Misalignment**:
   - Map `Pin` buttons (`35x22px`), route launch buttons (`177x22px`), scenario trigger buttons (`22px` tall), `Apply` (`48x22px`), and `Retrain ML` (`74x22px`) fall far below the 40px minimum target size.
   - Multi-line `<select>` wrapping ("Emergency Medicines & Vaccines (P1)") breaks horizontal grid alignment with adjacent controls.
   - Native file input renders unstyled against the dark surface; the Report textarea is pre-filled with real text rather than a placeholder.

3. **Flat Panels, Contrast Clashes & Missing Hierarchy**:
   - Standard light/pastel OpenStreetMap tiles with dense multilingual labels create harsh visual glare inside a dark navy chrome.
   - Route lines lack white casings, making cyan/orange routes blend into background roads; bridge badges (`84`, `78`, `68`, `64`), hospital `+` markers, and vehicles overlap directly on top of one another.
   - Scenario preset buttons share the same saturated red fill as destructive reset/closure buttons.
   - Schematic SVG labels collide heavily (`Mangan`/`Gangtok`, `Karimganj`/`Silchar`, `Noney`/`Imphal`, `Dibrugarh`/`Tinsukia`) and lack a legend.
   - Bottlenecks display raw unformatted durations (`1334968.6m`), singular/plural grammar bugs (`0 fails`), and squished charts without tooltips or separate scales.

4. **Missing Feedback & Broken Mobile Layout**:
   - Clicking `Preview Routes` provides no confirmation toast or drawer, and route ranking labels conflict when an alternative route has lower risk and shorter ETA than the recommended route.
   - Alerts defaults to `Active Only` showing an empty screen with no quick "Show All" action or map-focus link.
   - On `390x844` mobile, header + banner + 7 KPIs + cramped 6-tab bar consume ~77% of the screen, and the map/schematic pane is completely hidden with no way to view it.
