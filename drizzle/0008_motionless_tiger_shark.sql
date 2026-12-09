CREATE TABLE `user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`notification_preferences_json` text NOT NULL,
	`common_comments_json` text NOT NULL,
	`default_workbench` text NOT NULL,
	`favorite_template_ids_json` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `notifications` ADD `delivery_visible` integer DEFAULT 1 NOT NULL;