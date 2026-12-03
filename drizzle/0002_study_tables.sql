CREATE TABLE `study_snapshots` (
	`kind` text NOT NULL,
	`revision` integer NOT NULL,
	`payload` text NOT NULL,
	`owner_name` text,
	PRIMARY KEY(`kind`)
);
--> statement-breakpoint
CREATE TABLE `study_history` (
	`kind` text NOT NULL,
	`revision` integer NOT NULL,
	`payload` text NOT NULL,
	`owner_name` text,
	`captured_at` text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
	PRIMARY KEY(`kind`, `revision`)
);
