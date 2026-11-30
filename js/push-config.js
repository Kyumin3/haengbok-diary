// 급여 알림 서버(Cloudflare Worker) 주소와 VAPID 공개키. 둘 다 공개해도 되는 값이다.
// 비밀키는 저장소에 넣지 않고 Worker secret으로만 둔다 (README '급여 알림' 참고).
// 비워 두면 설정 화면에 '알림 서버가 아직 없어요'라고 나온다.
export const PUSH_WORKER_URL = 'https://haengbok-push.haengbok.workers.dev';
export const VAPID_PUBLIC_KEY = 'BIX6HXT4PI2_fLDmi7bPaI9kI7vYe1kDyZxFMiX8TqCj93rFt_l9G3Y8ymdFlnKqCAh3jlWCfyYzvkRs-HNvJ3E';
