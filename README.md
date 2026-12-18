# saioku.github.io

Personal website built with Astro and published on GitHub Pages.

## Pages

- **Blog** (`/`): Blog 1 — Coming soon
- **Apps** (`/apps/`): Type, a standalone typing test in a collapsed panel
- **About** (`/about/`): A short introduction and GitHub contribution calendar

Type is served from `public/type/`. It tries to load its word list from jsDelivr
and uses its bundled word list if the online source is unavailable. The site
theme follows your system preference by default, can be toggled from the header,
and is saved in your browser. Light mode uses a shared parchment background;
dark mode uses black. The About page loads contribution activity from the public
`github-contributions-api.jogruber.de` endpoint.

The Creating background uses extracted details from the Vitruvian Man and air
screw images in `public/`, with parchment texture from the Vitruvian image.
After changing either source, regenerate the optimized artwork with
`node tools/prepare-creating-artwork.mjs`. When the Vitruvian figure changes,
increment its version in `src/pages/apps.astro` to refresh cached copies.

## Develop

```sh
npm ci
npm run dev
```

Build and preview the static site locally with `npm run build` and
`npm run preview`.

## Publish

Pushing a commit to `master` runs the GitHub Actions workflow in
`.github/workflows/deploy.yml`, which builds the site and publishes the result.
In the repository's **Settings → Pages**, set the source to **GitHub Actions**
if it is not already configured. No separate deployment of Type is needed; its
files are included in the site build.
