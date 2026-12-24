CREATE TABLE `backup_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`room_number` int NOT NULL,
	`sender_number` int NOT NULL,
	`kind` varchar(16) NOT NULL,
	`body` text,
	`file_name` varchar(180),
	`sent_at` timestamp NOT NULL,
	`backed_up_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `backup_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `backup_messages_room_idx` ON `backup_messages` (`room_number`);