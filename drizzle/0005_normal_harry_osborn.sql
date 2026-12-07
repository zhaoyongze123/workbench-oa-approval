CREATE TABLE `system_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`category` text NOT NULL,
	`value_json` text NOT NULL,
	`updated_by` text,
	`updated_at` text NOT NULL
);
