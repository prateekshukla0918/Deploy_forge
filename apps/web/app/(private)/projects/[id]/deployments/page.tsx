"use client";
import { use } from "react";
import { Resource } from "@/components/projects";
import { Deployments } from "@/components/deployments";
import type { Project } from "@deployforge/shared";
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Resource<Project> path={"projects/" + id}>
      {(project) => <Deployments project={project} />}
    </Resource>
  );
}
