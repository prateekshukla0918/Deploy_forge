// Build a portable, explicitly allowlisted static site. Never copy the application tree.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "..");
const out = join(here, "dist");
const captures = [
  ["network", "Infrastructure", "infra-graph", "The Atlas API graph connects the Nginx gateway to the active release and shows the standby container and its Docker image."],
  ["terminal", "Deployments", "phase8/release", "The release view records the build, readiness checks and promotion of a Docker container."],
  ["pulse", "Observability", "phase8/monitoring", "The monitoring view pairs Prometheus measurements with the selected release."],
  ["flask", "Resilience lab", "resilience-results", "A controlled fault on a disposable application produces a report with baseline, disruption and recovery samples."],
  ["box", "Terraform", "cloud-plan", "The plan preview lists proposed infrastructure changes for review before the operator can apply them."],
];

await mkdir(out, {recursive:true});
for (const name of ["mark.svg", "stack.svg", "live.js", "live.css", "gallery.js", "styles.css", "vercel.json"]) {
  await copyFile(join(here,name), join(out,name));
}
const font = join(root, "node_modules/@fontsource-variable/geist");
await copyFile(join(font,"files/geist-latin-wght-normal.woff2"),join(out,"geist.woff2"));
await copyFile(join(font,"LICENSE"),join(out,"geist-license.txt"));

const tabs = [], panels = [];
for (const [n, [id, title, shot, caption]] of captures.entries()) {
  const png = await readFile(join(root,"screenshots",shot+".png"));
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  await writeFile(join(out,id+".png"),png);
  tabs.push(`<button type="button" id="tab-${id}" role="tab" aria-selected="${!n}" tabindex="${n?-1:0}" aria-controls="shot-${id}"><svg aria-hidden="true"><use href="#${id}"/></svg>${title}</button>`);
  panels.push(`<figure id="shot-${id}" role="tabpanel" aria-labelledby="tab-${id}" ${n?"hidden":""}>
    <a class="shot" href="${id}.png" aria-label="Expand ${title} screenshot">
      <img src="${id}.png" alt="${caption}" width="${width}" height="${height}" ${n?'loading="lazy"':''}>
    </a>
    <figcaption><span>0${n+1} / 0${captures.length}</span> ${caption}</figcaption>
  </figure>`);
}
await mkdir(join(out,"api"),{recursive:true});
await copyFile(join(here,"api/live.js"),join(out,"api/live.js"));
const live = await readFile(join(here,"live.html"),"utf8");
const template = await readFile(join(here,"index.html"),"utf8");
await writeFile(join(out,"index.html"),template.replace("<!--LIVE-->",live).replace("<!--TABS-->",tabs.join("\n")).replace("<!--CAPTURES-->",panels.join("\n")));
