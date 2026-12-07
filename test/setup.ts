import 'reflect-metadata';

// 테스트는 .env를 읽지 않는다. 외부 API를 부르지 않도록 mock 드라이버와 테스트 DB를 고정한다.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'mysql://dubu:dubu@localhost:3306/dubu_test';
process.env.YOUTUBE_DRIVER = 'mock';
process.env.SPOTIFY_DRIVER = 'mock';
process.env.RECOGNITION_DRIVER = 'mock';
process.env.MOCK_STEP_DELAY_MS = '0';
process.env.RATE_LIMIT_POST_PER_MIN = '1000';
