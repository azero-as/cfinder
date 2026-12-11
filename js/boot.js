// Runs before the page is drawn. The class lets the CSS hide the
// first-visit pitch until js/app.js knows whether this visitor has locks,
// so returning visitors don't see it flash. Without JavaScript the pitch
// stays visible, for search engines and link previews.
document.documentElement.classList.add('js');
