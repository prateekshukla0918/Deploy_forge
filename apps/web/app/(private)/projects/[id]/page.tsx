"use client";
import { useRouter } from "next/navigation";
import { use, useState, useContext } from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-alert-dialog";
import type { Project } from "@deployforge/shared";
import { Resource, Status } from "@/components/projects";
import { Editor } from "@/components/editor";
import { User } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { api, message } from "@/lib/api";
export default function Details({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const router = useRouter();
  const { id } = use(params);
  const [editing, edit] = useState(false),
    [error, set] = useState(""),
    [busy, wait] = useState(false);
  const user = useContext(User)!;
  return (
    <>
      <Link href="/projects" className="text-primary">
        ← Projects
      </Link>
      <Resource<Project> key={id} path={"projects/" + encodeURIComponent(id)}>
        {(p) =>
          editing ? (
            <>
              <h1>Edit project</h1>
              <Editor project={p} cancel={() => edit(false)} />
            </>
          ) : (
            <>
              <div className="flex items-center flex-wrap gap-4 mt-5">
                <h1 className="break-all">{p.name}</h1>
                <Status
                  stage={
                    p.deployments?.find((r) => r.role === "ACTIVE")
                      ?.condition ?? p.deployments?.[0]?.stage
                  }
                />
              </div>
              <Link
                className="inline-flex bg-primary text-black rounded-lg py-2 px-4 font-semibold"
                href={"/projects/" + id + "/deployments"}
              >
                Deployments
              </Link>
              <Link
                className="inline-block ml-3 text-primary"
                href={"/observability?project=" + id}
              >
                Observability
              </Link>
              <Link
                className="inline-block ml-3 text-primary"
                href={"/infrastructure?project=" + id}
              >
                Infrastructure
              </Link>
              <p>{p.description || "No description"}</p>
              <dl className="panel divide-y">
                {Object.entries({
                  Repository: (
                    <a href={p.repositoryUrl} className="text-primary">
                      {p.repositoryOwner}/{p.repositoryName} ↗
                    </a>
                  ),
                  Branch: p.branch,
                  Framework: p.framework,
                  Owner: user.name,
                  ...(p.visibility
                    ? {
                        Visibility: p.visibility,
                        Language: p.language ?? "Unspecified",
                        "Default branch": p.defaultBranch,
                        "Repository updated": new Date(
                          p.repositoryUpdatedAt!,
                        ).toLocaleString(),
                      }
                    : {}),
                  Created: new Date(p.createdAt).toLocaleString(),
                  Updated: new Date(p.updatedAt).toLocaleString(),
                  "Project ID": p.id,
                }).map(([label, value]) => (
                  <div
                    className="grid sm:grid-cols-[180px_1fr] py-3"
                    key={label}
                  >
                    <dt className="text-neutral-400">{label}</dt>
                    <dd className="break-all">{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex gap-3 flex-wrap">
                {!p.labApprovedAt && (
                  <Button onClick={() => edit(true)}>Edit project</Button>
                )}
                <Dialog.Root>
                  <Dialog.Trigger asChild>
                    <Button variant="outline" className="text-red-400">
                      Delete project
                    </Button>
                  </Dialog.Trigger>
                  <Dialog.Portal>
                    <Dialog.Overlay className="fixed inset-0 bg-black/75" />
                    <Dialog.Content className="panel fixed max-h-[90dvh] overflow-y-auto top-1/2 left-1/2 -translate-1/2 w-[90%] max-w-md space-y-4">
                      <Dialog.Title>Delete project?</Dialog.Title>
                      <Dialog.Description>
                        Permanently remove {p.name} from your workspace? The
                        GitHub repository will remain unchanged.
                      </Dialog.Description>
                      {error && (
                        <p className="error" role="alert">
                          {error}
                        </p>
                      )}
                      <div className="flex flex-wrap justify-end gap-3">
                        <Dialog.Cancel asChild>
                          <Button variant="outline">Cancel</Button>
                        </Dialog.Cancel>
                        <Button
                          variant="destructive"
                          disabled={busy}
                          onClick={async () => {
                            wait(true);
                            try {
                              await api("projects/" + p.id, "DELETE");
                              router.replace("/projects");
                            } catch (e) {
                              set(message(e));
                              wait(false);
                            }
                          }}
                        >
                          Confirm delete
                        </Button>
                      </div>
                    </Dialog.Content>
                  </Dialog.Portal>
                </Dialog.Root>
              </div>
            </>
          )
        }
      </Resource>
    </>
  );
}
