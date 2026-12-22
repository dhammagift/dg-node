// Override of legacy /assets/js/langswitch.js. The legacy file also cycled "Pāḷi / translation / both" on the hidden
// #language-button. That is gone: the results have the language pill (home.js #dg-langpill, Alt+Z in settings.js) and the
// reader its own buttons (megareader.js), while this second state, set by Alt+Z on the home page and kept in
// localStorage.paliToggleSearch, hid every translation in the results with the pill still showing them on.
// What stays: Shift+Space folds and unfolds the results' rows.
document.addEventListener("keydown", (event) => {
  if (!event.shiftKey || event.code !== "Space") return;
  if (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return; // a space being typed
  const showAll = document.getElementById("btn-show-all-children");
  if (!showAll) return;
  event.preventDefault();
  showAll.click();
});
