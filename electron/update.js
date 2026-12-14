// The Software Update page's renderer (update.html): plain browser JS, allowed by the page's script-src 'self'.
// It draws what update-view.cjs returns, through window.weftUpdate (update-preload.cjs), with textContent only.
(function () {
  var api = window.weftUpdate;
  var $ = function (id) { return document.getElementById(id); };

  function draw(v) {
    document.body.dataset.tone = v.tone;
    $("title").textContent = v.title;
    $("detail").textContent = v.detail;
    $("current").textContent = v.current;
    $("latest").textContent = v.latest;
    $("latest-row").hidden = !v.latest;
    $("checked").textContent = v.checked;
    drawNotes(v.notesBlocks || []);
    $("notes-wrap").hidden = !v.notes;
    drawProgress(v.progress);
    var bar = $("buttons");
    bar.textContent = "";
    v.buttons.forEach(function (b) {
      var el = document.createElement("button");
      el.type = "button";
      el.textContent = b.label;
      el.disabled = Boolean(b.disabled);
      if (b.primary) el.className = "primary";
      el.addEventListener("click", function () { api.act(b.action); });
      bar.appendChild(el);
    });
  }

  // The release notes, from release-notes.cjs's blocks: headings, bullets and paragraphs, built with textContent.
  function drawNotes(blocks) {
    var box = $("notes");
    box.textContent = "";
    var list = null;
    blocks.forEach(function (b) {
      if (b.kind !== "item") list = null;
      if (b.kind === "heading") {
        var h = document.createElement("h3");
        h.textContent = b.text;
        box.appendChild(h);
        return;
      }
      if (b.kind === "item" && !list) list = box.appendChild(document.createElement("ul"));
      var el = document.createElement(b.kind === "item" ? "li" : "p");
      b.spans.forEach(function (s) {
        var span = document.createElement(s.bold ? "strong" : s.code ? "code" : "span");
        span.textContent = s.text;
        el.appendChild(span);
      });
      (b.kind === "item" ? list : box).appendChild(el);
    });
  }

  // The download bar: a filled track when the size is known, a running one when it isn't.
  function drawProgress(p) {
    var wrap = $("progress");
    wrap.hidden = !p;
    if (!p) return;
    var fill = $("progress-fill");
    var label = $("progress-label");
    if (p.percent === null || p.percent === undefined) {
      wrap.classList.add("indeterminate");
      fill.style.width = "";
      label.textContent = "Downloading…";
      return;
    }
    wrap.classList.remove("indeterminate");
    fill.style.width = p.percent + "%";
    label.textContent = p.percent + "%";
  }

  api.onChange(draw);
  api.view().then(draw);
  // "Checked 5 min ago" stays current while the window is open.
  setInterval(function () { api.view().then(draw); }, 60000);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") api.act("close");
  });
})();
