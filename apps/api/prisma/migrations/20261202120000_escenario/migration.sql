-- CreateEnum
CREATE TYPE "WorshipMediaKind" AS ENUM ('VIDEO', 'AUDIO', 'IMAGE');

-- CreateEnum
CREATE TYPE "WorshipMediaPurpose" AS ENUM ('SERVICE_VIDEO', 'TRACK', 'BACKGROUND', 'LOGO');

-- CreateEnum
CREATE TYPE "WorshipItemKind" AS ENUM ('SONG', 'VIDEO');

-- AlterEnum
ALTER TYPE "Permission" ADD VALUE 'WORSHIP_VIEW';
ALTER TYPE "Permission" ADD VALUE 'WORSHIP_MANAGE';

-- CreateTable
CREATE TABLE "WorshipSong" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "author" TEXT,
    "key" TEXT NOT NULL DEFAULT 'C',
    "text" TEXT NOT NULL,
    "trackId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorshipSong_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorshipMedia" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "kind" "WorshipMediaKind" NOT NULL,
    "purpose" "WorshipMediaPurpose" NOT NULL,
    "name" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorshipMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorshipService" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorshipService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorshipServiceItem" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "WorshipItemKind" NOT NULL,
    "songId" TEXT,
    "mediaId" TEXT,

    CONSTRAINT "WorshipServiceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorshipAppearance" (
    "churchId" TEXT NOT NULL,
    "background" TEXT NOT NULL DEFAULT 'violeta',
    "churchName" TEXT,
    "logoId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorshipAppearance_pkey" PRIMARY KEY ("churchId")
);

-- CreateIndex
CREATE INDEX "WorshipSong_churchId_title_idx" ON "WorshipSong"("churchId", "title");

-- CreateIndex
CREATE INDEX "WorshipMedia_churchId_purpose_idx" ON "WorshipMedia"("churchId", "purpose");

-- CreateIndex
CREATE INDEX "WorshipService_churchId_date_idx" ON "WorshipService"("churchId", "date");

-- CreateIndex
CREATE INDEX "WorshipServiceItem_serviceId_position_idx" ON "WorshipServiceItem"("serviceId", "position");

-- CreateIndex
CREATE INDEX "WorshipServiceItem_songId_idx" ON "WorshipServiceItem"("songId");

-- CreateIndex
CREATE INDEX "WorshipServiceItem_mediaId_idx" ON "WorshipServiceItem"("mediaId");

-- AddForeignKey
ALTER TABLE "WorshipSong" ADD CONSTRAINT "WorshipSong_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "Church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipSong" ADD CONSTRAINT "WorshipSong_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "WorshipMedia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipMedia" ADD CONSTRAINT "WorshipMedia_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "Church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipService" ADD CONSTRAINT "WorshipService_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "Church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipServiceItem" ADD CONSTRAINT "WorshipServiceItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "WorshipService"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipServiceItem" ADD CONSTRAINT "WorshipServiceItem_songId_fkey" FOREIGN KEY ("songId") REFERENCES "WorshipSong"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipServiceItem" ADD CONSTRAINT "WorshipServiceItem_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "WorshipMedia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipAppearance" ADD CONSTRAINT "WorshipAppearance_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "Church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipAppearance" ADD CONSTRAINT "WorshipAppearance_logoId_fkey" FOREIGN KEY ("logoId") REFERENCES "WorshipMedia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

