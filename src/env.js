import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	LOCAL_CLOSURES_API_URL: { schema: (value) => value || 'http://127.0.0.1:3023/api/closures' }
});
