CREATE TABLE IF NOT EXISTS destination_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  classroom_id INT NULL,
  destination_name VARCHAR(150) NOT NULL,
  building_name VARCHAR(150) NOT NULL,
  lat DOUBLE NOT NULL,
  lng DOUBLE NOT NULL,
  requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (classroom_id) REFERENCES classrooms(id) ON DELETE SET NULL,
  INDEX idx_destination_user_time (user_id, requested_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
