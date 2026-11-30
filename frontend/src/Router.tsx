import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { ErrorNotFound, LoadingPage, Unhealthy } from "src/components";
import { useAuthState } from "src/context";
import { useHealth } from "src/hooks";
import { Shell } from "src/npmultra";

const Setup = lazy(() => import("src/pages/Setup"));
const Login = lazy(() => import("src/pages/Login"));
const Dashboard = lazy(() => import("src/npmultra/pages/Dashboard"));
const McpServer = lazy(() => import("src/npmultra/pages/McpServer"));
const Settings = lazy(() => import("src/npmultra/pages/Settings"));
const Certificates = lazy(() => import("src/npmultra/pages/Certificates"));
const Access = lazy(() => import("src/npmultra/pages/AccessLists"));
const ApiTokens = lazy(() => import("src/pages/ApiTokens"));
const AuditLog = lazy(() => import("src/npmultra/pages/AuditLog"));
const Logs = lazy(() => import("src/npmultra/pages/Logs"));
const Users = lazy(() => import("src/npmultra/pages/Users"));
const ProxyHosts = lazy(() => import("src/npmultra/pages/ProxyHosts"));
const RedirectionHosts = lazy(() => import("src/npmultra/pages/Redirections"));
const DeadHosts = lazy(() => import("src/npmultra/pages/DeadHosts"));
const Streams = lazy(() => import("src/npmultra/pages/Streams"));

function Router() {
	const health = useHealth();
	const { authenticated } = useAuthState();

	if (health.isLoading) {
		return <LoadingPage />;
	}

	if (health.isError || health.data?.status !== "OK") {
		return <Unhealthy />;
	}

	if (!health.data?.setup) {
		return <Setup />;
	}

	if (!authenticated) {
		return (
			<Suspense fallback={<LoadingPage />}>
				<Login />
			</Suspense>
		);
	}

	return (
		<BrowserRouter>
			<Shell>
				<Suspense fallback={<LoadingPage noLogo />}>
					<Routes>
						<Route path="*" element={<ErrorNotFound />} />
						<Route path="/login" element={<Navigate to="/" replace />} />
						<Route path="/certificates" element={<Certificates />} />
						<Route path="/access" element={<Access />} />
						<Route path="/api-tokens" element={<ApiTokens />} />
						<Route path="/audit-log" element={<AuditLog />} />
						<Route path="/logs" element={<Logs />} />
						<Route path="/mcp" element={<McpServer />} />
						<Route path="/settings" element={<Settings />} />
						<Route path="/users" element={<Users />} />
						<Route path="/nginx/proxy" element={<ProxyHosts />} />
						<Route path="/nginx/redirection" element={<RedirectionHosts />} />
						<Route path="/nginx/404" element={<DeadHosts />} />
						<Route path="/nginx/stream" element={<Streams />} />
						<Route path="/" element={<Dashboard />} />
					</Routes>
				</Suspense>
			</Shell>
		</BrowserRouter>
	);
}

export default Router;
