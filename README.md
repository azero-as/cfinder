# CFinder

Forgot the code to a number lock? Add the lock, choose how many digits it has
and which digits it uses, and the site shows one code at a time. Every code it
shows is saved, and no code is shown twice.

- **Next code** saves the next code you have not had before.
- **It opened!** marks the lock as opened and keeps the winning code.
  **It did not open after all** undoes that.
- **Add codes you already tried** takes codes you tried before using the site,
  typed, pasted or loaded from a text file. They are never shown to you.
- **Tried codes** lists every code, newest first. Type a code in the search box
  to see if it was tried. The × removes a code you skipped by mistake, so it
  can come up again.
- The site opens on the lock you used last. You can have as many locks as you
  like.
- The side panel lists every lock and holds **New lock**, **Import backup**
  and **Privacy**. It starts folded to a narrow strip on every visit; click the
  name at its top to open it and fold it again. On a phone the name is the top
  bar, and tapping it drops the panel over the page.
- **Lock settings** on a lock's page renames it, exports it as a backup file,
  or deletes it.
- A short privacy notice shows on the first visit, and again from **Privacy**
  in the side panel.
- Until you have a lock, a short explanation of the tool sits above and below
  the new-lock form. It is plain HTML in `index.html`, so search engines and
  link previews can read it.
- After one visit it works without a connection.
- Text contrast meets the [APCA](https://git.apcacontrast.com/documentation/APCA_in_a_Nutshell)
  Bronze levels in both light and dark mode.

## Your data

Everything is stored in your browser's IndexedDB. Nothing is sent anywhere, and
there are no cookies, analytics or ads. Clearing the site's data in the browser
deletes your locks, so use **Export backup** under **Lock settings** to keep a
copy of a lock, one file per lock. **Import backup** in the side panel brings
it back, also on another device. Importing adds to what is there and never
deletes anything. The backup file holds every tried code, including the one
that opened the lock, so keep it private.

The data belongs to the site's host name (its origin), not to its path:

- On `<user>.github.io`, every Pages site of that user shares one origin, so
  any of them can read this app's data. A custom subdomain gives the app an
  origin of its own.
- Moving the site to a new host name starts with no data there. Export a
  backup at the old address first, since GitHub redirects the old address once
  a custom domain is set, then import it at the new one.

## Run it locally

No build step and no dependencies. Serve the folder over HTTP (opening
`index.html` as a file does not work, since browsers block modules and
storage there):

```sh
npm start          # same as: python3 -m http.server 8000 --bind 127.0.0.1
```

Then open <http://localhost:8000>.

## Tests

```sh
npm test           # node --test, needs Node 20 or later
```

## Publish on GitHub Pages

1. Push the repository to GitHub.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, branch
   `main`, folder `/ (root)`, and save.
4. After a minute the site is at `https://<user>.github.io/<repository>/`.

To use your own subdomain:

1. If you have already saved tries, open the site, use **Export backup** and
   keep the file. After the next steps the old address redirects to the new
   one, and the data stored there can no longer be opened.
2. At your DNS provider, add a `CNAME` record from the subdomain (for example
   `locks.example.com`) to `<user>.github.io`.
3. In **Settings → Pages**, enter the subdomain under **Custom domain** and
   save. GitHub adds a `CNAME` file to the repository.
4. When the certificate is ready, tick **Enforce HTTPS**.
5. If you exported a backup, open the new address and use **Import backup**.

### Set the canonical link

The same page answers at more than one address (`/`, `/index.html`, with or
without `?…`). The canonical link names the one search engines should list.
Add it once the final address works over HTTPS:

1. In `index.html`, find the comment that starts with `TODO canonical`. Put
   your address in both lines, as the full `https://` address ending in `/`,
   and take away the `<!--` and `-->` around them:

   ```html
   <link rel="canonical" href="https://locks.example.com/">
   <meta property="og:url" content="https://locks.example.com/">
   ```

   The second line gives link previews the same address. The lines stay
   commented out until then: a live `example.com` address would tell search
   engines to list the wrong site.
2. Commit and push. GitHub Pages publishes it within a few minutes.
3. Check that it is live:

   ```sh
   curl -s https://locks.example.com/ | grep canonical
   ```

The site has one page, so it needs no sitemap.

## Files

| Path | What it does |
|---|---|
| `index.html` | The page, side panel and privacy notice |
| `css/style.css` | All styles, light and dark |
| `js/boot.js` | Hides the first-visit pitch until `app.js` knows whether to show it |
| `js/app.js` | The two screens (a lock, a new lock) and the side panel |
| `js/codes.js` | Picking untried codes and reading typed codes |
| `js/projects.js` | Which lock to open, and checking backup files |
| `js/db.js` | Reading and writing IndexedDB |
| `sw.js` | Keeps a copy of the files for offline use |
| `fonts/` | The Cinzel heading font and its licence (SIL Open Font License) |
| `manifest.webmanifest`, `icons/` | Name and icons when added to a home screen |
| `tests/` | Tests for `codes.js` and `projects.js` |
| `package.json` | Only the `npm start` and `npm test` commands; no dependencies |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are |
