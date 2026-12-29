import type { Metadata } from "next";
import { ApproveSignIn } from "@/features/app-sign-in/approve";
export const metadata: Metadata = { title: "Sign in to the app" };
export default function AppSignInPage() { return <ApproveSignIn />; }
