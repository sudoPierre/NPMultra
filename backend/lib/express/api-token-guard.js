import { looksLikeApiToken } from "../api-token.js";
import errs from "../error.js";

/**
 * API tokens only reach the endpoints listed here. Everything else stays with browser sessions:
 * GET /tokens would turn an API token into a full session token, /users/* changes passwords and
 * 2FA, /api-tokens would let a token create tokens, and the admin areas are out of scope anyway.
 */
const allowed = [
	{ methods: ["GET"], path: /^\/$/ },
	{ methods: ["GET"], path: /^\/schema\/?$/ },
	{ methods: ["GET"], path: /^\/users\/me\/?$/ },
	{ methods: ["GET"], path: /^\/reports\/hosts\/?$/ },
	{
		methods: ["GET", "POST", "PUT", "DELETE"],
		path: /^\/nginx\/(proxy-hosts|redirection-hosts|dead-hosts|streams|access-lists|certificates)(\/.*)?$/,
	},
	{ methods: ["GET", "POST", "DELETE"], path: /^\/mcp\/?$/ },
];

const denied = [
	// The archive holds the private key
	/^\/nginx\/certificates\/[^/]+\/download\/?$/,
	// Makes the server send requests to a host the caller chooses
	/^\/nginx\/certificates\/test-http\/?$/,
];

export const isAllowedForApiToken = (method, path) => {
	if (denied.some((re) => re.test(path))) {
		return false;
	}
	return allowed.some((rule) => rule.methods.includes(method) && rule.path.test(path));
};

export default function () {
	return (req, res, next) => {
		if (!looksLikeApiToken(res.locals.token) || req.method === "OPTIONS") {
			return next();
		}
		if (!isAllowedForApiToken(req.method, req.path)) {
			return next(new errs.PermissionError("API tokens cannot be used for this endpoint"));
		}
		next();
	};
}
