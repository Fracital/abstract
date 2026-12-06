using System;
using Windows.ApplicationModel.Activation;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Navigation;

namespace AbstractRemote
{
    sealed partial class App : Application
    {
        public App()
        {
            InitializeComponent();
        }

        protected override void OnLaunched(LaunchActivatedEventArgs e)
        {
            if (Window.Current.Content is not Frame root)
            {
                root = new Frame();
                root.NavigationFailed += OnNavigationFailed;
                Window.Current.Content = root;
            }
            if (root.Content == null)
            {
                root.Navigate(typeof(MainPage), e.Arguments);
            }
            Window.Current.Activate();
        }

        private static void OnNavigationFailed(object sender, NavigationFailedEventArgs e)
        {
            throw new InvalidOperationException("Could not open Abstract Remote: " + e.Exception.Message);
        }
    }
}
