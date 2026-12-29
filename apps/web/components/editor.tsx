"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Project, Metadata } from "@deployforge/shared";
import { api, message } from "@/lib/api";
import { Button } from "./ui/button";
import { Github } from "lucide-react";
export function Editor({
  project,
  cancel,
}: {
  project?: Project;
  cancel?: () => void;
}) {
  const router = useRouter();
  const [source, set] = useState<Metadata>(),
    [url, change] = useState(project?.repositoryUrl ?? ""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  return (
    <form
      key={source?.repositoryUrl}
      className="panel form max-w-2xl"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.currentTarget));
        wait(true);
        fail("");
        try {
          const result = await api<Project>(
            project ? "projects/" + project.id : "projects",
            project ? "PUT" : "POST",
            { ...data, importGithub: source ? true : undefined },
          );
          if (project) location.reload();
          else router.push("/projects/" + result.id);
        } catch (e) {
          fail(message(e));
          wait(false);
        }
      }}
    >
      <label>
        GitHub repository URL
        <input
          name="repositoryUrl"
          type="url"
          required
          readOnly={busy}
          placeholder="https://github.com/owner/repository"
          value={url}
          onChange={(e) => {
            change(e.target.value);
            set(undefined);
          }}
        />
      </label>
      {!project && (
        <div className="space-y-3">
          <Button
            type="button"
            variant="outline"
            disabled={!url || busy}
            onClick={async () => {
              wait(true);
              fail("");
              try {
                const repo = await api<Metadata>("github", "POST", {
                  repositoryUrl: url,
                });
                change(repo.repositoryUrl);
                set(repo);
              } catch (e) {
                fail(message(e));
              } finally {
                wait(false);
              }
            }}
          >
            <Github />
            Import from GitHub
          </Button>
          <p className="text-sm">
            {source
              ? [
                  source.visibility,
                  source.language,
                  source.defaultBranch,
                  "Updated " +
                    new Date(source.repositoryUpdatedAt).toLocaleDateString(),
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "Import public metadata or enter the details manually."}
          </p>
        </div>
      )}
      <label>
        Project name
        <input
          required
          name="name"
          maxLength={80}
          defaultValue={project?.name ?? source?.repositoryName}
        />
      </label>
      <label>
        Description
        <textarea
          name="description"
          maxLength={2000}
          rows={3}
          defaultValue={project?.description ?? source?.description}
        />
      </label>
      <div className="grid sm:grid-cols-2 gap-4">
        <label>
          Branch
          <input
            name="branch"
            required
            maxLength={255}
            defaultValue={project?.branch ?? source?.defaultBranch ?? "main"}
          />
        </label>
        <label>
          Framework
          <input
            required
            name="framework"
            list="frameworks"
            maxLength={60}
            placeholder="Select or enter"
            defaultValue={project?.framework}
          />
          <datalist id="frameworks">
            {["Next.js", "React", "Vue", "Express", "Static", "Other"].map(
              (f) => (
                <option value={f} key={f} />
              ),
            )}
          </datalist>
        </label>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="flex gap-3">
        <Button disabled={busy}>
          {busy ? "Please wait…" : project ? "Save changes" : "Create project"}
        </Button>
        {cancel && (
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
