ALTER TABLE `users` ADD `platform_active` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `workbench_sync_version` text DEFAULT '0' NOT NULL;--> statement-breakpoint
UPDATE `users` SET `workbench_sync_version` = CAST(`sync_version` AS TEXT);
