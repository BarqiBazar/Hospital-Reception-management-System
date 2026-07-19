import Login from "./Login";

// Route /admin/login — opens the unified login with the Super Admin role preselected.
const AdminLogin = () => <Login defaultRole="superadmin" />;

export default AdminLogin;
