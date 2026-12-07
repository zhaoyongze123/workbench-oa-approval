CREATE TABLE `approval_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`author_id` text NOT NULL,
	`content` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `approval_instances`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_comments_instance` ON `approval_comments` (`instance_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `approval_instances` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`template_version_id` text NOT NULL,
	`requester_id` text NOT NULL,
	`idempotency_key` text,
	`status` text NOT NULL,
	`current_stage_id` text,
	`form_data_json` text NOT NULL,
	`bpmn_state_json` text NOT NULL,
	`lock_version` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `approval_templates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`template_version_id`) REFERENCES `approval_template_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requester_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_instances_requester_status_created` ON `approval_instances` (`requester_id`,`status`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_instances_requester_idempotency` ON `approval_instances` (`requester_id`,`idempotency_key`);--> statement-breakpoint
CREATE TABLE `approval_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`stage_id` text NOT NULL,
	`assignee_id` text NOT NULL,
	`status` text NOT NULL,
	`decision` text,
	`comment` text,
	`transferred_from` text,
	`created_at` text NOT NULL,
	`handled_at` text,
	FOREIGN KEY (`instance_id`) REFERENCES `approval_instances`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_tasks_assignee_status` ON `approval_tasks` (`assignee_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_tasks_instance_stage` ON `approval_tasks` (`instance_id`,`stage_id`);--> statement-breakpoint
CREATE TABLE `approval_template_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`version_no` integer NOT NULL,
	`form_schema_json` text NOT NULL,
	`flow_rules_json` text NOT NULL,
	`bpmn_xml` text NOT NULL,
	`published_at` text NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `approval_templates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_template_version` ON `approval_template_versions` (`template_id`,`version_no`);--> statement-breakpoint
CREATE TABLE `approval_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`draft_form_schema_json` text NOT NULL,
	`draft_flow_config_json` text NOT NULL,
	`latest_version_no` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `approval_templates_code_unique` ON `approval_templates` (`code`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`channel` text NOT NULL,
	`action` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`instance_id`) REFERENCES `approval_instances`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_audit_instance_created` ON `audit_logs` (`instance_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`instance_id` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`is_read` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`) REFERENCES `approval_instances`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_notifications_user_read_created` ON `notifications` (`user_id`,`is_read`,`created_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`workbench_user_id` text NOT NULL,
	`display_name` text NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`department` text DEFAULT '' NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`manager_id` text,
	`sync_version` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_workbench_user_id_unique` ON `users` (`workbench_user_id`);