-- CreateEnum
CREATE TYPE "Stage" AS ENUM ('QUEUED', 'CLONING', 'BUILDING', 'STARTING', 'HEALTH_CHECKING', 'RUNNING', 'FAILED', 'CANCELLED', 'STOPPED');

-- CreateTable
CREATE TABLE "Deployment" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "repository" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "sha" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "delivery" TEXT,
    "jobId" TEXT NOT NULL,
    "stage" "Stage" NOT NULL DEFAULT 'QUEUED',
    "action" TEXT,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB NOT NULL,
    "encrypted" TEXT NOT NULL,
    "image" TEXT,
    "container" TEXT,
    "port" INTEGER,
    "url" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "builtAt" TIMESTAMP(3),
    "deployedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "failure" TEXT,
    "health" TEXT,

    CONSTRAINT "Deployment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeploymentLog" (
    "id" SERIAL NOT NULL,
    "deploymentId" UUID NOT NULL,
    "time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "message" TEXT NOT NULL,

    CONSTRAINT "DeploymentLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Deployment_delivery_key" ON "Deployment"("delivery");

-- CreateIndex
CREATE UNIQUE INDEX "Deployment_jobId_key" ON "Deployment"("jobId");

-- CreateIndex
CREATE INDEX "Deployment_projectId_createdAt_idx" ON "Deployment"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "Deployment_stage_idx" ON "Deployment"("stage");

-- CreateIndex
CREATE INDEX "DeploymentLog_deploymentId_id_idx" ON "DeploymentLog"("deploymentId", "id");

-- AddForeignKey
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploymentLog" ADD CONSTRAINT "DeploymentLog_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one pending action/build per project, including simultaneous API requests.
CREATE UNIQUE INDEX one_pending ON "Deployment"("projectId") WHERE "action" IS NOT NULL OR "stage" IN ('QUEUED','CLONING','BUILDING','STARTING','HEALTH_CHECKING');
