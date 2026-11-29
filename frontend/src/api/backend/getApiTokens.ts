import * as api from "./base";
import type { ApiToken } from "./models";

export async function getApiTokens(all = false): Promise<ApiToken[]> {
	return await api.get({
		url: "/api-tokens",
		params: all ? { all: "1" } : {},
	});
}
