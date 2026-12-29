# DeployForge public showcase

[Open the portfolio](https://deployforge-portfolio-six.vercel.app/) · [Local application setup](../README.md)

This static site presents five original screenshots, links to the recorded experiments and describes which operations require the private local application. It makes no API calls. The illustration is a simplified view of the stack.

## Reproduce the site

From the repository root, run `npm ci` if dependencies are missing. Then run the following commands.

```sh
node showcase/build.mjs
python3 -m http.server 8080 --bind 127.0.0.1 --directory showcase/dist
```

Open [the preview](http://127.0.0.1:8080). No database, Docker daemon or environment file is needed.

## Publish a revision

The Vercel project is `deployforge-portfolio`. It uses a manual static deployment. Build first, check the contents of `showcase/dist`, then deploy only that directory from the intended Hobby account.

```sh
vercel deploy showcase/dist --project deployforge-portfolio --prod
```

The build copies the selected PNGs from [screenshots](../screenshots), the Geist font and its license, and the static site assets. It leaves the local Next.js application, workers and backend out of the upload. Update the measured results only when corresponding [test evidence](../reports/phase8) is available.
