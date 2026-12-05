import type { Team } from "../types";

export type SeedResolved = { summary: string; requestType: string; finalTeam: Team; description: string };
/** startTeam is set only while the Owning team is empty. It differs from the team the history favours, so the 2-hop demo ends in a re-route proposal. */
export type SeedOpen = { summary: string; requestType: string; description: string; startTeam: Team; comments: string[] };

const r = (requestType: string, finalTeam: Team, title: string, description: string): SeedResolved => ({
  summary: `[Demo] ${title}`,
  requestType,
  finalTeam,
  description,
});

export function seedPlan(): { requestTypes: string[]; resolved: SeedResolved[]; open: SeedOpen[] } {
  return {
    requestTypes: ["VPN access", "Laptop setup", "Account unlock"],
    resolved: [
      r("VPN access", "Identity", "VPN login rejected after password reset", "VPN says AUTH_TIMEOUT since I changed my password yesterday."),
      r("VPN access", "Identity", "VPN MFA prompt never arrives", "I never get the MFA push when I sign in to the VPN."),
      r("VPN access", "Identity", "VPN says my account is not in the VPN group", "Error AUTH_DENIED on the VPN client, worked last week."),
      r("VPN access", "Identity", "VPN token expired on new phone", "Moved my authenticator to a new phone and the VPN rejects my code."),
      r("VPN access", "Network", "VPN connects but no internal sites load", "VPN shows connected but intranet pages time out from the Austin office."),
      r("Laptop setup", "Desktop", "New laptop needs standard image", "Day one at the company, laptop is still on the factory install."),
      r("Laptop setup", "Desktop", "Laptop will not enroll in device management", "Enrollment fails at 80 percent with error 0x80180014."),
      r("Laptop setup", "Desktop", "Docking station not detected on new laptop", "Dual monitors stay black when I plug into the dock."),
      r("Laptop setup", "Access", "New laptop cannot open shared drive", "Shared drive prompts for credentials and then says access denied."),
      r("Account unlock", "Access", "Account locked after too many attempts", "Locked out this morning after a typo streak on my password."),
      r("Account unlock", "Access", "Locked out of the HR portal", "HR portal says my account is disabled."),
      r("Account unlock", "Access", "Service account locked on weekly job", "The weekly report job fails with ACCOUNT_LOCKED."),
    ],
    open: [
      {
        summary: "[Demo] Can't connect to VPN from home",
        requestType: "VPN access",
        description: "Can't connect to VPN from home since this morning.",
        startTeam: "Network",
        comments: ["I'm on macOS 15.1.", "The error says AUTH_TIMEOUT after about 30 seconds."],
      },
      {
        summary: "[Demo] New laptop will not finish setup",
        requestType: "Laptop setup",
        description: "My new laptop got stuck during setup and I can't start work.",
        startTeam: "Access",
        comments: ["It's a Windows 11 23H2 machine.", "Setup stops with error 0x80180014.", "I'm at the Denver office."],
      },
      {
        summary: "[Demo] Locked out of my account",
        requestType: "Account unlock",
        description: "I'm locked out and can't sign in to anything.",
        startTeam: "Identity",
        comments: ["I'm in the Chicago office on a Windows 10 desktop.", "The message says ACCOUNT_LOCKED (error 775)."],
      },
    ],
  };
}
