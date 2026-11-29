CREATE TABLE `area_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` integer NOT NULL,
	`area_id` integer NOT NULL,
	`type` text NOT NULL,
	`actor_user_id` integer,
	`from_user_id` integer,
	`to_user_id` integer,
	`round` integer NOT NULL,
	`note` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `stocktake_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `area_events_area_idx` ON `area_events` (`area_id`);--> statement-breakpoint
CREATE TABLE `session_areas` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` integer NOT NULL,
	`name` text NOT NULL,
	`assigned_user_id` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`round` integer DEFAULT 1 NOT NULL,
	`recount_note` text,
	`completed_at` text,
	`completed_by_user_id` integer,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `stocktake_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assigned_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`completed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `session_areas_session_idx` ON `session_areas` (`session_id`);--> statement-breakpoint
ALTER TABLE `scan_events` ADD `area_id` integer REFERENCES session_areas(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `scan_events` ADD `area_round` integer;--> statement-breakpoint
ALTER TABLE `scan_events` ADD `excluded` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `scan_events` ADD `review_reason` text;--> statement-breakpoint
ALTER TABLE `scan_events` ADD `reviewed_at` text;--> statement-breakpoint
CREATE INDEX `scan_area_idx` ON `scan_events` (`area_id`);