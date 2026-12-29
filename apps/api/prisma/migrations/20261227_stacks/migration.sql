-- CreateTable
CREATE TABLE "Stack" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "readyPlan" UUID,
    "recorded" JSONB NOT NULL DEFAULT '[]',
    "outputs" JSONB NOT NULL DEFAULT '{}',
    "busy" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Stack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StackRun" (
    "id" UUID NOT NULL,
    "stackId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "operation" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "planId" UUID,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "summary" JSONB NOT NULL DEFAULT '[]',
    "drift" JSONB NOT NULL DEFAULT '[]',
    "logs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "digest" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "StackRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Stack_projectId_name_key" ON "Stack"("projectId", "name");

-- CreateIndex
CREATE INDEX "StackRun_stackId_createdAt_idx" ON "StackRun"("stackId", "createdAt");

-- CreateIndex
CREATE INDEX "StackRun_status_idx" ON "StackRun"("status");

-- AddForeignKey
ALTER TABLE "Stack" ADD CONSTRAINT "Stack_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StackRun" ADD CONSTRAINT "StackRun_stackId_fkey" FOREIGN KEY ("stackId") REFERENCES "Stack"("id") ON DELETE CASCADE ON UPDATE CASCADE;


CREATE UNIQUE INDEX "StackRun_pending" ON "StackRun"("stackId") WHERE "endedAt" IS NULL;
