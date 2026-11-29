import * as api from "./base";
import type { ApiToken } from "./models";

export async function revokeApiToken(id: number): Promise<ApiToken> {
	return await api.del({
		url: `/api-tokens/${id}`,
	});
}
