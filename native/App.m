// Safari finds an extension through the app that holds it. Opening the app shows it in Safari's settings.
#import <Cocoa/Cocoa.h>
#import <SafariServices/SafariServices.h>
int main(void) {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [SFSafariApplication showPreferencesForExtensionWithIdentifier:@"dev.pierrev.margin.extension"
                                                 completionHandler:^(NSError *error) {
                                                   if (error) NSLog(@"Margin: %@", error);
                                                   dispatch_async(dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
                                                 }];
    [NSApp run];
  }
}
