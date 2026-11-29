CREATE TABLE `pdfAnnotations` (
	`id` text PRIMARY KEY NOT NULL,
	`bookmarkId` text NOT NULL,
	`userId` text NOT NULL,
	`assetId` text NOT NULL,
	`pageIndex` integer NOT NULL,
	`type` text NOT NULL,
	`color` text,
	`text` text,
	`note` text,
	`rect` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`bookmarkId`) REFERENCES `bookmarks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `pdfAnnotations_bookmarkId_idx` ON `pdfAnnotations` (`bookmarkId`);--> statement-breakpoint
CREATE INDEX `pdfAnnotations_userId_idx` ON `pdfAnnotations` (`userId`);