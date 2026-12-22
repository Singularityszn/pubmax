// The /privacy item for what a sign-in, and a sign-out, leave on the device.
export default function SignInStorageNote() {
  return (
    <li>
      A sign-in session, if you signed in, so you stay signed in. It lives
      in your browser and refreshes in the background. A first-party
      sign-in cookie also keeps a session renewal token and your sign-in
      email address on this device for up to 400 days, renewed while you
      use the site, so clearing browser storage does not sign you out.
      Signing out removes it. When you sign out, a second cookie notes
      that you left, so nobody is signed back in if you had no signal. It
      doesn&rsquo;t say who you are. It goes once our server has removed the
      first one, when someone signs in again, or after 400 days.
    </li>
  );
}
