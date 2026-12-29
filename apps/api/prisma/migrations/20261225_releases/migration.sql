-- CreateEnum
CREATE TYPE "ReleaseRole" AS ENUM ('CANDIDATE', 'ACTIVE', 'PREVIOUS', 'RESERVE', 'RETIRED');

-- AlterTable
ALTER TABLE "Deployment" ADD COLUMN     "checkedAt" TIMESTAMP(3),
ADD COLUMN     "condition" TEXT NOT NULL DEFAULT 'STARTING',
ADD COLUMN     "failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "incidentAt" TIMESTAMP(3),
ADD COLUMN     "originalContainer" TEXT,
ADD COLUMN     "originalImage" TEXT,
ADD COLUMN     "phase" TEXT NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "promotedAt" TIMESTAMP(3),
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "recoveryMs" INTEGER,
ADD COLUMN     "role" "ReleaseRole" NOT NULL DEFAULT 'CANDIDATE',
ADD COLUMN     "rollback" TEXT,
ADD COLUMN     "successes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "verifiedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ReleaseEvent" (
    "id" SERIAL NOT NULL,
    "deploymentId" UUID NOT NULL,
    "time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "duration" INTEGER,

    CONSTRAINT "ReleaseEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReleaseEvent_deploymentId_time_idx" ON "ReleaseEvent"("deploymentId", "time");

-- AddForeignKey
ALTER TABLE "ReleaseEvent" ADD CONSTRAINT "ReleaseEvent_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

UPDATE "Deployment" SET role='ACTIVE', phase='STABLE', "promotedAt"="deployedAt" WHERE stage='RUNNING';
UPDATE "Deployment" SET role='RETIRED',phase=stage::text,condition='UNAVAILABLE' WHERE stage IN ('FAILED','STOPPED','CANCELLED');
UPDATE "Deployment" SET "originalImage"=image,"originalContainer"=container;
CREATE UNIQUE INDEX one_active ON "Deployment"("projectId") WHERE role='ACTIVE';
CREATE UNIQUE INDEX one_previous ON "Deployment"("projectId") WHERE role='PREVIOUS';
