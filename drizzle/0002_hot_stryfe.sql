ALTER TABLE `approval_tasks` ADD `task_type` text DEFAULT 'approval' NOT NULL;--> statement-breakpoint
ALTER TABLE `approval_tasks` ADD `step_order` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `approval_tasks` ADD `due_at` text;--> statement-breakpoint
ALTER TABLE `approval_template_versions` ADD `ui_schema_json` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `approval_template_versions` ADD `flow_schema_version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `approval_templates` ADD `category` text DEFAULT '通用' NOT NULL;--> statement-breakpoint
ALTER TABLE `approval_templates` ADD `enabled` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `approval_templates` ADD `draft_ui_schema_json` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `notifications` ADD `dedupe_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_notifications_dedupe` ON `notifications` (`user_id`,`dedupe_key`);