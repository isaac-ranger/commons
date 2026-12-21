// Watching is a separate view of the same house. It neither changes the
// observer's room nor reopens the talk in the new tab.
export function lakeMenu(doc, reading) {
  const menu = doc.getElementById("lake-menu");
  const summary = menu.querySelector("summary");
  const list = doc.getElementById("lake-follows");
  let previous = "";
  function refresh(lake = reading()) {
    if (!menu.open) return;
    const craft = lake?.open && lake.known && Date.now() <= lake.fresh_until_ms ? lake.craft ?? [] : [];
    const key = JSON.stringify(craft.map(c => [c.id, c.name, c.owner]));
    if (key === previous) return;
    previous = key;
    list.replaceChildren(...craft.map(c => {
      const link = doc.createElement("a");
      link.href = "../lake/index.html?" + new URLSearchParams({ follow: c.id });
      link.textContent = c.name + (c.owner ? " · " + c.owner.charAt(0).toUpperCase() + c.owner.slice(1) : "") + " ↗";
      link.target = "_blank";
      link.rel = "noopener";
      return link;
    }));
  }
  menu.addEventListener("toggle", () => {
    if (!menu.open) return;
    refresh();
    const choices = menu.querySelector(".lake-choices");
    const stage = menu.closest("#stage").getBoundingClientRect();
    const width = choices.offsetWidth;
    const top = summary.getBoundingClientRect().bottom;
    const left = Math.max(stage.left + 8, Math.min(stage.right - width - 8, summary.getBoundingClientRect().right - width));
    choices.style.left = left - menu.getBoundingClientRect().left + "px";
    choices.style.maxHeight = Math.max(76, Math.min(stage.bottom, doc.documentElement.clientHeight) - top - 18) + "px";
  });
  doc.addEventListener("click", e => {
    if (menu.open && (!menu.contains(e.target) || e.target.closest("a"))) menu.open = false;
  });
  doc.addEventListener("focusin", e => {
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });
  doc.addEventListener("keydown", e => {
    if (e.key === "Escape" && menu.open) {
      e.preventDefault();
      menu.open = false;
      summary.focus();
    }
  });
  return { refresh };
}
