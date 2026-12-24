CREATE TABLE `room_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`room_id` varchar(48) NOT NULL,
	`kind` varchar(16) NOT NULL,
	`guest_number` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `room_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `room_events` ADD CONSTRAINT `room_events_room_id_chat_rooms_id_fk` FOREIGN KEY (`room_id`) REFERENCES `chat_rooms`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `room_events_room_idx` ON `room_events` (`room_id`,`id`);