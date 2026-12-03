"""Rebuild the portable slideshow showcase, including real generated artwork."""

import base64
import io
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from PIL import Image, ImageDraw


def file_entry(identifier, name, data):
    return dict(id=identifier, name=name, mimeType="image/png", size=len(data),
                dataUrl="data:image/png;base64," + base64.b64encode(data).decode())


SPHERE_CODE = '''# %% A rippled sphere
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

u, v = np.meshgrid(np.linspace(0, 2*np.pi, 110), np.linspace(0, np.pi, 70))
r = 1 + 0.14*np.sin(7*u)*np.sin(5*v)
x, y, z = r*np.cos(u)*np.sin(v), r*np.sin(u)*np.sin(v), r*np.cos(v)
fig = plt.figure(figsize=(8, 6), facecolor="#11182a")
ax = fig.add_subplot(111, projection="3d", facecolor="#11182a")
ax.plot_surface(x, y, z, cmap="cool", linewidth=0, antialiased=True)
ax.set_box_aspect((1, 1, 1))
ax.view_init(elev=25, azim=35)
ax.set_axis_off()
fig.subplots_adjust(left=0, right=1, bottom=0, top=1)
print("Rippled sphere: 110 × 70 samples; amplitude 0.14")
result = {"columns": ["Property", "Value"], "rows": [["Samples", "7700"], ["Ripple amplitude", "0.14"]]}
'''
scope = {}
exec(SPHERE_CODE, scope)
buffer = io.BytesIO()
scope["fig"].savefig(buffer, format="png", dpi=110, facecolor="#11182a")
sphere = file_entry("sphere-preview", "sphere.png", buffer.getvalue())
plt.close("all")

image = Image.new("RGB", (1000, 620), "#10182b")
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((24, 24, 976, 596), 24, fill="#202b42", outline="#8398c8", width=2)
draw.text((58, 52), "INDIGO / OBSERVATORY", fill="#e3ceff", font_size=32)
for i, (label, metric) in enumerate([("REVENUE", "$4.2M"), ("TEAMS", "1,480"), ("NPS", "+58")]):
    left = 55 + i * 305
    draw.rounded_rectangle((left, 112, left+280, 235), 14, fill="#131d32")
    draw.text((left+20, 130), label, fill="#a6b0d1", font_size=19)
    draw.text((left+20, 168), metric, fill="#d5b5ff", font_size=36)
for i, height in enumerate([50, 90, 75, 135, 160, 175, 215, 245]):
    left = 80 + i * 105
    draw.rounded_rectangle((left, 535-height, left+60, 535), 8, fill=(120+i*12, 118+i*10, 230))
draw.text((64, 558), "Published from Image Studio · Q3 performance", fill="#aebbdc", font_size=20)
buffer = io.BytesIO()
image.save(buffer, format="PNG")
product = file_entry("product-preview", "observatory.png", buffer.getvalue())

slides = [
    ("Connected ideas, presented", "title", "## A presentation built from a canvas\n\nMarkdown supplies the story. Connected workspaces supply the evidence.\n\n**12 layouts · live Math Lab curves · Python 3D · editable tables · published images**"),
    ("Revenue by region", "two-column", "{{source:revenue-bars}}\n\n---\n\n## From DataTableWorkspace\n\nThe chart on the left reads **numeric revenue columns** from the connected Regional Revenue table.\n\n- Compare North America, Europe and APAC.\n- Edit a cell in that workspace and watch the bars update.\n- Click the source badge to switch between table, bar and line views."),
    ("Damped oscillation", "wide-left", "{{source:math-curves}}\n\n---\n\n## From MathLabWorkspace\n\nTwo curves share the same $x$ domain:\n\n$y = A \\sin(x)e^{-dx}$\n\nThe plot is sampled from the connected Math Lab's equations and parameters, rather than displaying equation text.\n\n**Try:** change damping from 0.12 to 0.3 in Math Lab."),
    ("A sphere with a twist", "two-column", "{{source:python-sphere}}\n\n---\n\n## From PythonSandboxWorkspace\n\nA real matplotlib 3D surface with **7,700 sampled vertices**.\n\nThe radius varies with longitude and latitude, producing ripples across the sphere.\n\nA saved figure is included, so this slide works immediately. Press **Run** in Python Sandbox to regenerate it; this source follows the first published image."),
    ("Design meets data", "wide-right", "## From ImageWorkspace\n\nThis dashboard illustration is a published PNG from Image Studio.\n\nCrop, recolor or annotate it there, publish the result, and select the new image using the source badge.\n\n**Layout is independent of content:** this region could equally hold a table or plot.\n\n---\n\n{{source:product-image}}"),
    ("The evidence, stacked", "two-row", "## Quarterly operating metrics\n\n{{source:quarterly-table}}\n\n---\n\n**Reading the numbers:** revenue grew 18%, active teams rose 23%, and churn declined. These are table cells from a connected workspace, not a screenshot or copied Markdown table."),
    ("Three views of one story", "three-column", "## Momentum\n\n{{source:revenue-mini}}\n\n---\n\n## Product\n\n![Published dashboard](observatory.png)\n\n---\n\n## Next steps\n\n- Expand the enterprise beta.\n- Improve onboarding.\n- Keep regional owners accountable.\n\nOne layout mixes a source chart, a Markdown image and a list."),
    ("Three beats of a launch", "three-row", "**01 · Observe** — Math Lab makes changing assumptions visible. Use the damping parameter to test the response.\n\n---\n\n**02 · Compute** — Python Sandbox turns a small numerical model into an exportable 3D figure.\n\n---\n\n**03 · Explain** — TextEditor supplies the narrative while inline tags keep supporting evidence connected."),
    ("Two perspectives", "diagonal", "## The opportunity\n\nAPAC is growing fastest. Regional owners can inspect the same data that appears in this presentation.\n\n**23% growth** is a reason to investigate, not a conclusion.\n\n---\n\n## The response\n\nAssign a pilot owner, validate demand, then expand.\n\n| Action | Owner |\n|---|---|\n| Interviews | Product |\n| Pilot | Sales |\n| Review | Analytics |"),
    ("A connected toolkit", "cards", "## Model\n\nMath Lab\n\n- Equations and parameters\n- Continuous curves\n- Table-backed line plots\n\n---\n\n## Generate\n\nPython Sandbox\n\n- NumPy computation\n- Matplotlib figures\n- Saved published images\n\n---\n\n## Present\n\nSlide Show\n\n- Named content tags\n- Layout per slide\n- Keyboard presentation"),
    ("Make the evidence visible", "quote", "> The purpose of computing is insight, not numbers.\n\n— Richard Hamming\n\n{{source:closing-plot}}"),
    ("Build your own connected story", "hero", "## Start in TextEditor\n\n1. Add a section with **+ Section**.\n2. Separate regions with `---`.\n3. Insert a named tag with **+ Source tag**.\n4. Click the tag to choose a connected workspace and view.\n5. Choose a layout, then **Present**.\n\nThe same tag keeps its source when you change layouts or reorder sections."),
    ("Notes and reproducibility", "full", "## Everything is included\n\nThe graph contains editable source data, plottable equations, runnable Python and published PNGs. No model or external image service is needed.\n\n| Evidence | Source | Refresh |\n|---|---|---|\n| Revenue chart | Data Table | Edit a value |\n| Damped curves | Math Lab | Edit an equation |\n| Rippled sphere | Python Sandbox | Press Run |\n| Dashboard | Image Studio | Publish PNG |\n\n**Tip:** source badges are hidden during presentation. Escape returns to editing."),
]


def workspace(identifier, name, kind, x, y, width=500, height=440, **extra):
    return dict(id=identifier, name=name, type=kind, x=x, y=y, width=width, height=height, contents=[], **extra)


deck = workspace("slides-text", "Author the story · deck.slides.md", "text-editor", 0, 0, 580, 820,
                 editor=dict(name="deck.slides.md", text="\n\n".join("# %% " + title + "\n\n" + body for title, _, body in slides)))
regional = workspace("slides-regional", "Regional Revenue · edit a value", "data-table", 700, 0,
                     tool=dict(kind="data-table", columns=["Region", "Revenue", "Target"], rows=[["N. America", "1850", "1700"], ["Europe", "1240", "1200"], ["APAC", "780", "640"], ["LatAm", "340", "380"], ["Middle East", "190", "180"]]))
metrics = workspace("slides-data", "Quarterly operating metrics", "data-table", 700, 540,
                    tool=dict(kind="data-table", columns=["Metric", "Q2", "Q3", "Change"], rows=[["Revenue", "$3.5M", "$4.2M", "+18%"], ["Active teams", "1200", "1480", "+23%"], ["Churn", "4.1%", "3.2%", "−0.9pp"], ["NPS", "42", "58", "+16"]]))
math = workspace("slides-math", "Math Lab · damped oscillation", "math-lab", 1280, 0,
                 tool=dict(kind="math-lab", expressions="A = 1\ndamping = 0.12\ny = A * sin(x) * exp(-damping * x)\ny = A * cos(x) * exp(-damping * x)", sourceId="", parameters={}, bounds=[0, 18, -1.2, 1.2], xColumn="x", yColumn="y", fitKind="none"))
python = workspace("slides-sandbox", "Python Sandbox · rippled sphere", "python-sandbox", 1280, 540, height=620, autoUpdate=False,
                   tool=dict(kind="python-sandbox", text=SPHERE_CODE, output="Rippled sphere: 110 × 70 samples; amplitude 0.14", files=[sphere], table=dict(kind="data-table", **scope["result"]), settings=dict(results=json.dumps([dict(title="A rippled sphere", stdout="Rippled sphere: 110 × 70 samples; amplitude 0.14", stderr="", imageIds=[sphere["id"]], error=False, durationMs=100)]))))
studio = workspace("slides-image", "Image Studio · dashboard artwork", "image-studio", 700, 1080,
                   tool=dict(kind="image-studio", text="", output="Published dashboard artwork", settings={}, files=[product]))
settings = {f"tpl:{i}": layout for i, (_, layout, _) in enumerate(slides)}
settings.update(deckSource="slides-text", headerText="OBSERVATORY / CONNECTED WORKSPACES", footerText="Live evidence · editable story")
for tag, source, view in [("revenue-bars", regional, "bar"), ("math-curves", math, "line"), ("python-sphere", python, "image"), ("product-image", studio, "image"), ("quarterly-table", metrics, "table"), ("revenue-mini", regional, "bar"), ("closing-plot", math, "line")]:
    settings[f"binding:{tag}"] = json.dumps(dict(workspaceId=source["id"], view=view))
show = workspace("slides", "Slide Show · connected showcase", "slide-show", 1900, 0, 1100, 820,
                 tool=dict(kind="slide-show", text="", output="", settings=settings))
sources = [deck, regional, metrics, math, python, studio]
wires = [dict(id=f"slide-wire-{i}", source=source["id"], target="slides", sourcePort=dict(side="right", t=0.5), targetPort=dict(side="left", t=(i+1)/7)) for i, source in enumerate(sources)]
result = dict(format="indigoq", version=1, graph=dict(workspaces=[*sources, show], wires=wires))
path = Path(__file__).resolve().parents[1] / "frontend/public/examples/slide-show.json"
path.write_text(json.dumps(result, indent=2) + "\n")
print(f"Wrote {len(slides)} slides, {len(sources)+1} workspaces, real sphere and dashboard PNGs to {path}")
