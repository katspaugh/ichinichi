// Applies the chosen theme before the first paint. The app's own code comes later,
// and the content security policy allows no inline script.
try {
  const theme = localStorage.getItem("dailynote_theme_v1");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch {
  // Without storage there is no choice to apply.
}
