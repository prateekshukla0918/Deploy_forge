import { z } from "zod";
import type { Metadata } from "@deployforge/shared";
export class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function repository(url: string) {
  const parts =
    /^https:\/\/github\.com\/([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)\/([\w.-]{1,104})\/?$/i.exec(
      url,
    );
  const repositoryName = parts?.[2].replace(/\.git$/i, "");
  if (
    !parts ||
    !repositoryName ||
    repositoryName.length > 100 ||
    /^\.+$/.test(repositoryName)
  )
    throw new Failure(400, "Use https://github.com/owner/repository.");
  return {
    repositoryName,
    repositoryOwner: parts[1],
    repositoryUrl: "https://github.com/" + parts[1] + "/" + repositoryName,
  };
}
const schema = z.object({
  name: z.string(),
  owner: z.object({ login: z.string() }),
  private: z.boolean(),
  visibility: z.string(),
  description: z.string().nullable(),
  language: z.string().nullable(),
  default_branch: z.string(),
  updated_at: z.iso.datetime(),
});
export async function github(url: string): Promise<Metadata> {
  const repo = repository(url);
  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch(
      "https://api.github.com/repos/" +
        repo.repositoryOwner +
        "/" +
        repo.repositoryName,
      {
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        headers: {
          Accept: "application/vnd.github+json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
      },
    );
    if (response.status === 404)
      throw new Failure(404, "Public repository not found.");
    if ([403, 429].includes(response.status))
      throw new Failure(429, "GitHub limited this request. Try again later.");
    if (!response.ok)
      throw new Failure(
        502,
        "GitHub could not retrieve this repository. Check its current URL.",
      );
    const data = schema.parse(await response.json());
    if (data.private || data.visibility !== "public")
      throw new Failure(404, "Public repository not found.");
    return {
      ...repository("https://github.com/" + data.owner.login + "/" + data.name),
      description: data.description ?? "",
      language: data.language,
      defaultBranch: data.default_branch,
      repositoryUpdatedAt: data.updated_at,
      visibility: data.visibility,
    };
  } catch (e) {
    if (e instanceof Failure) throw e;
    throw new Failure(
      502,
      "Cannot reach GitHub or read its response. Try again.",
    );
  }
}
