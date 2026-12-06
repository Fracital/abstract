using System;
using System.Threading;
using System.Threading.Tasks;
using Windows.Gaming.Input;
using Windows.System;
using Windows.UI.Core;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Navigation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.Web.WebView2.Core;

namespace AbstractRemote
{
    public sealed partial class MainPage : Page
    {
        private static readonly Uri ViewerUri = new Uri("https://staging.abstracteducation.loan/?section=remote");
        private readonly TimeSpan frameInterval = TimeSpan.FromMilliseconds(16);
        private readonly Timer gamepadTimer;
        private GamepadReading previous;
        private bool hasPrevious;
        private bool suspended;

        public MainPage()
        {
            InitializeComponent();
            ApplicationView.GetForCurrentView().SetDesiredBoundsMode(ApplicationViewBoundsMode.UseCoreWindow);
            Viewer.NavigationStarting += OnNavigationStarting;
            Viewer.NavigationCompleted += OnNavigationCompleted;
            Viewer.NewWindowRequested += OnNewWindowRequested;
            Viewer.Source = ViewerUri;
            gamepadTimer = new Timer(_ => _ = PollGamepad(), null, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
        }

        protected override void OnNavigatedTo(NavigationEventArgs e)
        {
            base.OnNavigatedTo(e);
            suspended = false;
            gamepadTimer.Change(TimeSpan.Zero, frameInterval);
        }

        protected override void OnNavigatedFrom(NavigationEventArgs e)
        {
            suspended = true;
            gamepadTimer.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            base.OnNavigatedFrom(e);
        }

        private static bool IsTrusted(Uri uri) =>
            uri.Scheme == Uri.UriSchemeHttps &&
            string.Equals(uri.Host, "staging.abstracteducation.loan", StringComparison.OrdinalIgnoreCase) &&
            string.IsNullOrEmpty(uri.UserInfo);

        private static void OnNavigationStarting(WebView2 sender, CoreWebView2NavigationStartingEventArgs args)
        {
            if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out Uri target) || !IsTrusted(target))
            {
                args.Cancel = true;
            }
        }

        private static void OnNewWindowRequested(WebView2 sender, CoreWebView2NewWindowRequestedEventArgs args)
        {
            args.Handled = true;
        }

        private void OnNavigationCompleted(WebView2 sender, CoreWebView2NavigationCompletedEventArgs args)
        {
            if (args.IsSuccess)
            {
                Startup.Visibility = Visibility.Collapsed;
            }
        }

        private async Task PollGamepad()
        {
            if (suspended || Gamepad.Gamepads.Count == 0)
            {
                return;
            }
            GamepadReading reading = Gamepad.Gamepads[0].GetCurrentReading();
            if (!hasPrevious)
            {
                previous = reading;
                hasPrevious = true;
                return;
            }
            bool menu = Pressed(reading, GamepadButtons.Menu) && !Pressed(previous, GamepadButtons.Menu);
            bool view = Pressed(reading, GamepadButtons.View) && !Pressed(previous, GamepadButtons.View);
            bool back = Pressed(reading, GamepadButtons.B) && !Pressed(previous, GamepadButtons.B);
            previous = reading;
            if (menu)
            {
                await Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
                {
                    Windows.UI.Xaml.Input.FocusManager.TryMoveFocus(Windows.UI.Xaml.Input.FocusNavigationDirection.Next);
                });
            }
            // The standard Gamepad API handles navigation and remote input.
            // Keep native shell controls separate to avoid duplicate B/View actions.
        }

        private static bool Pressed(GamepadReading reading, GamepadButtons button) =>
            (reading.Buttons & button) == button;
    }
}
