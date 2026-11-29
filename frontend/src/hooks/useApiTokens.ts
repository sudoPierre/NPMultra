import { useQuery } from "@tanstack/react-query";
import { type ApiToken, getApiTokens } from "src/api/backend";

const fetchApiTokens = (all = false) => {
	return getApiTokens(all);
};

const useApiTokens = (all = false, options = {}) => {
	return useQuery<ApiToken[], Error>({
		queryKey: ["api-tokens", { all }],
		queryFn: () => fetchApiTokens(all),
		staleTime: 10 * 1000,
		...options,
	});
};

export { fetchApiTokens, useApiTokens };
