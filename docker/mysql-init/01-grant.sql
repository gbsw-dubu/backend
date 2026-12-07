-- 로컬 개발용. prisma migrate dev는 임시 shadow DB를 만들었다 지우고, e2e 테스트는 dubu_test DB를 쓴다.
CREATE DATABASE IF NOT EXISTS dubu_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON *.* TO 'dubu'@'%';
FLUSH PRIVILEGES;
