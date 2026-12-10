CREATE TABLE `approval_workflow_checkpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`parent_activation_id` text,
	`state_json` text NOT NULL,
	`waiting_stage_ids_json` text NOT NULL,
	`selected_approvers_json` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `approval_instances`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_workflow_checkpoints_instance_created` ON `approval_workflow_checkpoints` (`instance_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `approval_instances` ADD `current_activation_id` text;--> statement-breakpoint
ALTER TABLE `approval_tasks` ADD `activation_id` text;--> statement-breakpoint
ALTER TABLE `approval_template_versions` ADD `design_snapshot_json` text;--> statement-breakpoint
CREATE INDEX `idx_templates_status_enabled_name_id` ON `approval_templates` (`status`,`enabled`,`name`,`id`);--> statement-breakpoint
CREATE INDEX `idx_users_active_display_id` ON `users` (`is_active`,`platform_active`,`display_name`,`id`);--> statement-breakpoint
CREATE INDEX `idx_users_department_active_display_id` ON `users` (`department_id`,`is_active`,`platform_active`,`display_name`,`id`);--> statement-breakpoint
CREATE INDEX `idx_users_manager_active_display_id` ON `users` (`manager_id`,`is_active`,`platform_active`,`display_name`,`id`);