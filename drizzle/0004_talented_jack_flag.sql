CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text,
	`uploader_id` text NOT NULL,
	`original_name` text NOT NULL,
	`storage_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `approval_instances`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploader_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attachments_storage_key_unique` ON `attachments` (`storage_key`);--> statement-breakpoint
CREATE INDEX `idx_attachments_instance` ON `attachments` (`instance_id`);--> statement-breakpoint
ALTER TABLE `approval_tasks` ADD `reminded_at` text;--> statement-breakpoint
ALTER TABLE `approval_tasks` ADD `remind_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `approval_templates` ADD `launch_policy_json` text DEFAULT '{"mode":"all"}' NOT NULL;