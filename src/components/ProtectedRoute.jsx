import React from "react";
import { Navigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { useAuth } from "../context/AuthContext";
import DashboardLayout from "./DashboardLayout";
import PageSkeleton from "./PageSkeleton";

const ProtectedRoute = ({ children }) => {
  const { user, loading } = useAuth();

  // Sidebar/top bar render immediately regardless of auth state (see
  // Sidebar.jsx's own loading-aware skeleton for the user-info block) —
  // only the actual page content is swapped for a skeleton, instead of the
  // whole screen going blank/dark while Firebase resolves on every refresh.
  if (loading) {
    return (
      <DashboardLayout>
        <PageSkeleton />
      </DashboardLayout>
    );
  }

  // In the app, signed-out users (logout, expired session) land on the
  // sign up / log in welcome screen rather than straight on the login form.
  if (!user) return <Navigate to={Capacitor.isNativePlatform() ? "/" : "/login"} replace />;
  return children;
};

export default ProtectedRoute;
