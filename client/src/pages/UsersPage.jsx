import { useEffect, useMemo, useState } from "react";
import api from "../api/client";

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString("en-LK") : "-";

const formatRoleName = (role) => {
  if (role === "rep") return "Sales Representative";
  if (role === "manager") return "Manager";
  if (role === "admin") return "Admin";
  return role;
};

const UsersPage = () => {
  const [pendingUsers, setPendingUsers] = useState([]);
  const [approvedUsers, setApprovedUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [selectedUser, setSelectedUser] = useState(null);
  const [roleDraft, setRoleDraft] = useState("rep");
  const [statusDraft, setStatusDraft] = useState("active");
  const [rejectionReason, setRejectionReason] = useState("");
  const [resetTarget, setResetTarget] = useState(null);
  const [tempPassword, setTempPassword] = useState("");
  const [resettingPassword, setResettingPassword] = useState(false);
  const [resetError, setResetError] = useState("");

  const authHeader = useMemo(() => {
    const token = localStorage.getItem("token");
    return { Authorization: `Bearer ${token}` };
  }, []);

  const loadUsers = async () => {
    setLoading(true);
    setError("");
    try {
      const [pendingRes, approvedRes] = await Promise.all([
        api.get("/api/users/pending", { headers: authHeader }),
        api.get("/api/users", { headers: authHeader, params: { approvalStatus: "approved" } })
      ]);
      setPendingUsers(pendingRes.data || []);
      setApprovedUsers(approvedRes.data || []);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load users");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const handleSelect = (user) => {
    setSelectedUser(user);
    setRoleDraft(user.role || "rep");
    setStatusDraft(user.status || "active");
    setRejectionReason(user.rejectionReason || "");
  };

  const handleApprove = async (user, roleOverride) => {
    try {
      await api.patch(
        `/api/users/${user._id}/approve`,
        { role: roleOverride || user.role },
        { headers: authHeader }
      );
      await loadUsers();
      setSelectedUser(null);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to approve user");
    }
  };

  const handleReject = async (user, reasonOverride) => {
    try {
      await api.patch(
        `/api/users/${user._id}/reject`,
        { reason: reasonOverride || rejectionReason },
        { headers: authHeader }
      );
      await loadUsers();
      setSelectedUser(null);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to reject user");
    }
  };

  const currentUserId = useMemo(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem("user") || "{}");
      return parsed.id || parsed._id || "";
    } catch {
      return "";
    }
  }, []);

  const handleRoleUpdate = async () => {
    if (!selectedUser) {
      return;
    }

    if (roleDraft === selectedUser.role) {
      return;
    }

    if (currentUserId && String(selectedUser._id) === String(currentUserId)) {
      setError("You cannot change your own admin role while signed in.");
      return;
    }

    const confirmed = window.confirm(
      `Change role for "${selectedUser.name}" from ${formatRoleName(
        selectedUser.role
      )} to ${formatRoleName(roleDraft)}?\n\nමෙම පරිශීලකයාගේ තනතුර වෙනස් කිරීමට ඔබට විශ්වාසද?`
    );
    if (!confirmed) {
      return;
    }

    setError("");
    try {
      await api.patch(
        `/api/users/${selectedUser._id}/role`,
        { role: roleDraft },
        { headers: authHeader }
      );
      setSelectedUser((prev) => (prev ? { ...prev, role: roleDraft } : prev));
      await loadUsers();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to update role");
    }
  };

  const handleStatusUpdate = async () => {
    if (!selectedUser) {
      return;
    }

    if (statusDraft === selectedUser.status) {
      return;
    }

    if (
      currentUserId &&
      String(selectedUser._id) === String(currentUserId) &&
      statusDraft !== "active"
    ) {
      setError("You cannot deactivate your own active admin account.");
      return;
    }

    const confirmed = window.confirm(
      `Change account status for "${selectedUser.name}" from ${String(
        selectedUser.status || "active"
      ).toUpperCase()} to ${statusDraft.toUpperCase()}?${statusDraft === "inactive"
        ? "\n\nThis user will immediately lose login and API access. (මෙම ගිණුම අක්‍රිය කළ විට පිවිසීම අවහිර වේ.)"
        : ""
      }`
    );
    if (!confirmed) {
      return;
    }

    setError("");
    try {
      await api.patch(
        `/api/users/${selectedUser._id}/status`,
        { status: statusDraft },
        { headers: authHeader }
      );
      setSelectedUser((prev) => (prev ? { ...prev, status: statusDraft } : prev));
      await loadUsers();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to update status");
    }
  };

  const promptRejectReason = async (user) => {
    const reason = window.prompt("Enter rejection reason", "");
    if (reason === null) {
      return;
    }
    await handleReject(user, reason);
  };

  const openResetPasswordModal = (user) => {
    setResetTarget(user);
    setTempPassword("");
    setResetError("");
  };

  const closeResetPasswordModal = () => {
    setResetTarget(null);
    setTempPassword("");
    setResetError("");
    setResettingPassword(false);
  };

  const handleConfirmResetPassword = async (e) => {
    e.preventDefault();
    if (!resetTarget) return;

    const trimmed = tempPassword.trim();
    if (trimmed.length < 6) {
      setResetError("Temporary password must be at least 6 characters.");
      return;
    }

    setResettingPassword(true);
    setResetError("");
    setError("");
    setSuccess("");
    try {
      await api.patch(
        `/api/users/${resetTarget._id}/reset-password`,
        { newPassword: trimmed },
        { headers: authHeader }
      );
      setSuccess(
        `Password reset for ${resetTarget.name} (${resetTarget.email}). Share the temporary password securely with the user.`
      );
      closeResetPasswordModal();
    } catch (err) {
      setResetError(err.response?.data?.message || "Failed to reset password.");
    } finally {
      setResettingPassword(false);
    }
  };

  return (
    <section className="space-y-6">
      <div className="rounded-2xl bg-white/80 p-6 shadow">
        <h1 className="text-2xl font-semibold">User Approvals</h1>
        <p className="text-ink/60">Review, approve, and manage access requests.</p>
      </div>

      {error && (
        <div className="rounded-2xl border border-clay/30 bg-clay/10 px-4 py-3 text-sm text-clay">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-2xl border border-leaf/30 bg-leaf/10 px-4 py-3 text-sm text-leaf flex items-center justify-between gap-3">
          <span>{success}</span>
          <button
            type="button"
            onClick={() => setSuccess("")}
            className="text-xs font-bold text-leaf/80 hover:text-leaf"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white/80 p-6 text-sm text-ink/60 shadow">
          Loading users...
        </div>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div className="space-y-6">
            <div className="rounded-2xl bg-white/90 p-6 shadow">
              <div className="text-sm font-semibold text-ink/70">Pending Approvals</div>
              <div className="mt-4 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs uppercase text-ink/50">
                    <tr>
                      <th className="py-2 pr-4">Name</th>
                      <th className="py-2 pr-4">Email</th>
                      <th className="py-2 pr-4">Requested Role</th>
                      <th className="py-2 pr-4">Registered Date</th>
                      <th className="py-2 pr-4">Approval Status</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slatewash">
                    {pendingUsers.map((user) => (
                      <tr key={user._id}>
                        <td className="py-2 pr-4 font-semibold">{user.name}</td>
                        <td className="py-2 pr-4">{user.email}</td>
                        <td className="py-2 pr-4">{formatRoleName(user.role)}</td>
                        <td className="py-2 pr-4">{formatDate(user.createdAt)}</td>
                        <td className="py-2 pr-4">
                          <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-700">
                            {user.approvalStatus}
                          </span>
                        </td>
                        <td className="py-2">
                          <div className="flex flex-wrap gap-2">
                            <button
                              className="rounded-full bg-ink px-3 py-1 text-xs font-semibold text-sand"
                              onClick={() => handleApprove(user)}
                              type="button"
                            >
                              Approve
                            </button>
                            <button
                              className="rounded-full border border-ink/20 px-3 py-1 text-xs font-semibold"
                              onClick={() => promptRejectReason(user)}
                              type="button"
                            >
                              Reject
                            </button>
                            <button
                              className="rounded-full border border-ink/20 px-3 py-1 text-xs font-semibold"
                              onClick={() => handleSelect(user)}
                              type="button"
                            >
                              View Details
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {pendingUsers.length === 0 && (
                      <tr>
                        <td className="py-3 text-ink/60" colSpan="6">
                          No pending users.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl bg-white/90 p-6 shadow">
              <div className="text-sm font-semibold text-ink/70">Approved Users</div>
              <div className="mt-4 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs uppercase text-ink/50">
                    <tr>
                      <th className="py-2 pr-4">Name</th>
                      <th className="py-2 pr-4">Email</th>
                      <th className="py-2 pr-4">Role</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slatewash">
                    {approvedUsers.map((user) => (
                      <tr key={user._id}>
                        <td className="py-2 pr-4 font-semibold">{user.name}</td>
                        <td className="py-2 pr-4">{user.email}</td>
                        <td className="py-2 pr-4">{formatRoleName(user.role)}</td>
                        <td className="py-2 pr-4">
                          <span className="rounded-full bg-leaf/10 px-2 py-1 text-xs font-semibold text-leaf">
                            {user.status}
                          </span>
                        </td>
                        <td className="py-2">
                          <div className="flex flex-wrap gap-2">
                            <button
                              className="rounded-full border border-ink/20 px-3 py-1 text-xs font-semibold"
                              onClick={() => handleSelect(user)}
                              type="button"
                            >
                              View Details
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {approvedUsers.length === 0 && (
                      <tr>
                        <td className="py-3 text-ink/60" colSpan="5">
                          No approved users yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white/90 p-6 shadow">
            <div className="text-sm font-semibold text-ink/70">User Details</div>
            {selectedUser ? (
              <div className="mt-4 space-y-4">
                <div>
                  <div className="text-xs uppercase tracking-[0.2em] text-ink/50">Name</div>
                  <div className="text-sm font-semibold">{selectedUser.name}</div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-[0.2em] text-ink/50">Email</div>
                  <div className="text-sm">{selectedUser.email}</div>
                </div>
                <div>
                  <label className="text-xs uppercase tracking-[0.2em] text-ink/50">
                    Role
                    <select
                      className="mt-2 w-full rounded-xl border border-slatewash px-3 py-2 text-sm"
                      value={roleDraft}
                      onChange={(event) => setRoleDraft(event.target.value)}
                    >
                      <option value="manager">Manager</option>
                      <option value="rep">Sales Representative</option>
                      <option value="admin">Admin</option>
                    </select>
                  </label>
                </div>

                {selectedUser.approvalStatus === "approved" && (
                  <div>
                    <label className="text-xs uppercase tracking-[0.2em] text-ink/50">
                      Status
                      <select
                        className="mt-2 w-full rounded-xl border border-slatewash px-3 py-2 text-sm"
                        value={statusDraft}
                        onChange={(event) => setStatusDraft(event.target.value)}
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </label>
                  </div>
                )}

                {selectedUser.approvalStatus !== "approved" && (
                  <div>
                    <label className="text-xs uppercase tracking-[0.2em] text-ink/50">
                      Rejection Reason
                      <textarea
                        className="mt-2 w-full rounded-xl border border-slatewash px-3 py-2 text-sm"
                        rows="3"
                        placeholder="Reason for rejection"
                        value={rejectionReason}
                        onChange={(event) => setRejectionReason(event.target.value)}
                      />
                    </label>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    className="rounded-full border border-ink/20 px-4 py-2 text-xs font-semibold"
                    onClick={handleRoleUpdate}
                    type="button"
                  >
                    Update Role
                  </button>
                  {selectedUser.approvalStatus === "pending" && (
                    <>
                      <button
                        className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-sand"
                        onClick={() => handleApprove(selectedUser, roleDraft)}
                        type="button"
                      >
                        Approve User
                      </button>
                      <button
                        className="rounded-full border border-ink/20 px-4 py-2 text-xs font-semibold"
                        onClick={() => handleReject(selectedUser, rejectionReason)}
                        type="button"
                      >
                        Reject User
                      </button>
                    </>
                  )}
                  {selectedUser.approvalStatus === "approved" && (
                    <>
                      <button
                        className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-sand"
                        onClick={handleStatusUpdate}
                        type="button"
                      >
                        Update Status
                      </button>
                      <button
                        className="rounded-full border border-clay/40 bg-clay/10 px-4 py-2 text-xs font-semibold text-clay hover:bg-clay/20 transition"
                        onClick={() => openResetPasswordModal(selectedUser)}
                        type="button"
                      >
                        Reset Password
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-4 text-sm text-ink/60">Select a user to view details.</div>
            )}
          </div>
        </div>
      )}

      {/* Admin Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm px-4">
          <form
            onSubmit={handleConfirmResetPassword}
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-slatewash space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slatewash pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-clay">
                  Admin Password Reset
                </span>
                <h3 className="text-lg font-bold text-ink mt-0.5">
                  Reset Password for {resetTarget.name}
                </h3>
                <p className="text-xs text-ink/60">{resetTarget.email}</p>
              </div>
              <button
                type="button"
                onClick={closeResetPasswordModal}
                disabled={resettingPassword}
                className="text-xs font-bold text-ink/50 hover:text-ink px-2 py-1"
              >
                Close
              </button>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 leading-relaxed">
              Set a temporary password (minimum 6 characters) and share it with the staff member so they can sign in immediately.
              <div className="mt-1">තාවකාලික මුරපදයක් (අක්ෂර 6ක් හෝ ඊට වැඩි) ඇතුළත් කර පරිශීලකයාට ලබා දෙන්න.</div>
            </div>

            {resetError && (
              <div className="rounded-xl border border-clay/40 bg-clay/10 px-3 py-2 text-xs font-medium text-clay">
                {resetError}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold uppercase text-ink/70 mb-1.5">
                Temporary Password *
              </label>
              <input
                type="text"
                minLength={6}
                required
                className="w-full rounded-xl border border-slatewash px-3.5 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-clay/20 focus:border-clay"
                placeholder="e.g. Jsp@2026"
                value={tempPassword}
                onChange={(e) => {
                  setTempPassword(e.target.value);
                  if (resetError) setResetError("");
                }}
                disabled={resettingPassword}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slatewash/60">
              <button
                type="button"
                onClick={closeResetPasswordModal}
                disabled={resettingPassword}
                className="rounded-xl border border-slatewash px-4 py-2 text-xs font-semibold text-ink hover:bg-slatewash/40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resettingPassword || tempPassword.trim().length < 6}
                className="rounded-xl bg-clay px-5 py-2 text-xs font-bold text-white hover:bg-clay/90 disabled:opacity-50"
              >
                {resettingPassword ? "Resetting..." : "Confirm Password Reset"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};

export default UsersPage;
