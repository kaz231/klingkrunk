#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#include <stdbool.h>
#include <stdint.h>

typedef void (*SFNotificationCallback)(int64_t task_id,
                                       const char *category_id,
                                       const char *action_id);

static SFNotificationCallback g_callback = NULL;

@interface SFNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@end

static SFNotificationDelegate *g_delegate = nil;

@implementation SFNotificationDelegate

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:
             (void (^)(UNNotificationPresentationOptions options))completionHandler {
#if __MAC_OS_X_VERSION_MIN_REQUIRED >= 110000
  completionHandler(UNNotificationPresentationOptionBanner |
                    UNNotificationPresentationOptionSound);
#else
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  completionHandler(UNNotificationPresentationOptionAlert |
                    UNNotificationPresentationOptionSound);
#pragma clang diagnostic pop
#endif
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
    didReceiveNotificationResponse:(UNNotificationResponse *)response
             withCompletionHandler:(void (^)(void))completionHandler {
  if (g_callback != NULL) {
    UNNotificationContent *content = response.notification.request.content;
    NSDictionary *userInfo = content.userInfo;
    NSNumber *taskIdNum = userInfo[@"task_id"];
    int64_t taskId = [taskIdNum isKindOfClass:[NSNumber class]]
                         ? [taskIdNum longLongValue]
                         : 0;
    const char *categoryCStr = [content.categoryIdentifier UTF8String];
    const char *actionCStr = [response.actionIdentifier UTF8String];
    g_callback(taskId,
               categoryCStr != NULL ? categoryCStr : "",
               actionCStr != NULL ? actionCStr : "");
  }
  completionHandler();
}

@end

bool sf_notifications_init(SFNotificationCallback callback) {
  if ([[NSBundle mainBundle] bundleIdentifier] == nil) {
    NSLog(@"[notifications] Skipping UNUserNotificationCenter init: process has no bundleIdentifier");
    return false;
  }

  @try {
    g_callback = callback;
    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    g_delegate = [[SFNotificationDelegate alloc] init];
    center.delegate = g_delegate;

    UNNotificationAction *mergeAction =
        [UNNotificationAction actionWithIdentifier:@"PR_ACTION_SQUASH_MERGE"
                                             title:@"Squash & Merge"
                                           options:UNNotificationActionOptionNone];
    UNNotificationAction *openAction =
        [UNNotificationAction actionWithIdentifier:@"PR_ACTION_OPEN"
                                             title:@"Open in App"
                                           options:UNNotificationActionOptionForeground];
    UNNotificationAction *openWorkflowAction =
        [UNNotificationAction actionWithIdentifier:@"WORKFLOW_ACTION_OPEN"
                                             title:@"Open Workflow"
                                           options:UNNotificationActionOptionForeground];
    UNNotificationAction *dismissAction =
        [UNNotificationAction actionWithIdentifier:@"PR_ACTION_DISMISS"
                                             title:@"Dismiss"
                                           options:UNNotificationActionOptionNone];

    UNNotificationCategory *prReadyCategory = [UNNotificationCategory
        categoryWithIdentifier:@"PR_READY_CATEGORY"
                       actions:@[ mergeAction, openAction, dismissAction ]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    UNNotificationCategory *prMergedCategory = [UNNotificationCategory
        categoryWithIdentifier:@"PR_MERGED_CATEGORY"
                       actions:@[ openAction, dismissAction ]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    UNNotificationCategory *approvalCategory = [UNNotificationCategory
        categoryWithIdentifier:@"AGENT_APPROVAL_CATEGORY"
                       actions:@[ openWorkflowAction, dismissAction ]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    [center setNotificationCategories:[NSSet setWithObjects:prReadyCategory,
                                                            prMergedCategory,
                                                            approvalCategory,
                                                            nil]];

    [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert |
                                             UNAuthorizationOptionSound)
                          completionHandler:^(BOOL granted, NSError *_Nullable error) {
                            if (error != nil) {
                              NSLog(@"[notifications] authorization error: %@", error);
                            } else if (!granted) {
                              NSLog(@"[notifications] notification permission not granted");
                            }
                          }];
    return true;
  } @catch (NSException *exception) {
    NSLog(@"[notifications] failed to initialize UNUserNotificationCenter: %@", exception);
    return false;
  }
}

static void sf_send_pr_notification(int64_t task_id,
                                    NSString *identifier,
                                    NSString *categoryIdentifier,
                                    NSString *defaultTitle,
                                    const char *title,
                                    const char *subtitle,
                                    const char *body,
                                    const char *pr_url) {
  if ([[NSBundle mainBundle] bundleIdentifier] == nil) {
    return;
  }

  NSString *titleStr = title ? [NSString stringWithUTF8String:title] : defaultTitle;
  NSString *subtitleStr = subtitle ? [NSString stringWithUTF8String:subtitle] : @"";
  NSString *bodyStr = body ? [NSString stringWithUTF8String:body] : @"";
  NSString *prUrlStr = pr_url ? [NSString stringWithUTF8String:pr_url] : @"";

  UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
  content.title = titleStr;
  if (subtitleStr.length > 0) {
    content.subtitle = subtitleStr;
  }
  content.body = bodyStr;
  content.sound = [UNNotificationSound defaultSound];
  content.categoryIdentifier = categoryIdentifier;
  content.userInfo = @{
    @"task_id" : @(task_id),
    @"pr_url" : prUrlStr,
  };

  UNNotificationRequest *request =
      [UNNotificationRequest requestWithIdentifier:identifier
                                           content:content
                                           trigger:nil];

  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  [center addNotificationRequest:request
           withCompletionHandler:^(NSError *_Nullable error) {
             if (error != nil) {
               NSLog(@"[notifications] failed to deliver %@ notification: %@",
                     categoryIdentifier,
                     error);
             }
           }];
}

void sf_notifications_send_pr_ready(int64_t task_id,
                                    const char *title,
                                    const char *subtitle,
                                    const char *body,
                                    const char *pr_url) {
  NSString *identifier = [NSString stringWithFormat:@"pr-ready-%lld", task_id];
  sf_send_pr_notification(task_id,
                          identifier,
                          @"PR_READY_CATEGORY",
                          @"PR Ready to Merge",
                          title,
                          subtitle,
                          body,
                          pr_url);
}

void sf_notifications_send_pr_merged(int64_t task_id,
                                     const char *title,
                                     const char *subtitle,
                                     const char *body,
                                     const char *pr_url) {
  if ([[NSBundle mainBundle] bundleIdentifier] != nil) {
    NSString *readyIdentifier = [NSString stringWithFormat:@"pr-ready-%lld", task_id];
    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    [center removeDeliveredNotificationsWithIdentifiers:@[ readyIdentifier ]];
    [center removePendingNotificationRequestsWithIdentifiers:@[ readyIdentifier ]];
  }

  NSString *identifier = [NSString stringWithFormat:@"pr-merged-%lld", task_id];
  sf_send_pr_notification(task_id,
                          identifier,
                          @"PR_MERGED_CATEGORY",
                          @"PR Merged",
                          title,
                          subtitle,
                          body,
                          pr_url);
}

void sf_notifications_send_approval_required(int64_t task_id,
                                             const char *title,
                                             const char *subtitle,
                                             const char *body) {
  if ([[NSBundle mainBundle] bundleIdentifier] == nil) {
    return;
  }

  NSString *titleStr =
      title ? [NSString stringWithUTF8String:title] : @"Agent Approval Required";
  NSString *subtitleStr = subtitle ? [NSString stringWithUTF8String:subtitle] : @"";
  NSString *bodyStr = body ? [NSString stringWithUTF8String:body] : @"";

  UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
  content.title = titleStr;
  if (subtitleStr.length > 0) {
    content.subtitle = subtitleStr;
  }
  content.body = bodyStr;
  content.sound = [UNNotificationSound defaultSound];
  content.categoryIdentifier = @"AGENT_APPROVAL_CATEGORY";
  content.userInfo = @{
    @"task_id" : @(task_id),
  };

  NSString *identifier = [NSString stringWithFormat:@"agent-approval-%lld", task_id];
  UNNotificationRequest *request =
      [UNNotificationRequest requestWithIdentifier:identifier
                                           content:content
                                           trigger:nil];

  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  [center addNotificationRequest:request
           withCompletionHandler:^(NSError *_Nullable error) {
             if (error != nil) {
               NSLog(@"[notifications] failed to deliver AGENT_APPROVAL_CATEGORY notification: %@",
                     error);
             }
           }];
}

void sf_notifications_send_error(int64_t task_id,
                                 const char *title,
                                 const char *body) {
  if ([[NSBundle mainBundle] bundleIdentifier] == nil) {
    return;
  }

  NSString *titleStr = title ? [NSString stringWithUTF8String:title] : @"PR Merge Failed";
  NSString *bodyStr = body ? [NSString stringWithUTF8String:body] : @"";

  UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
  content.title = titleStr;
  content.body = bodyStr;
  content.sound = [UNNotificationSound defaultSound];
  content.userInfo = @{
    @"task_id" : @(task_id),
  };

  NSString *identifier = [NSString stringWithFormat:@"pr-merge-error-%lld", task_id];
  UNNotificationRequest *request =
      [UNNotificationRequest requestWithIdentifier:identifier
                                           content:content
                                           trigger:nil];

  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  [center addNotificationRequest:request
           withCompletionHandler:^(NSError *_Nullable error) {
             if (error != nil) {
               NSLog(@"[notifications] failed to deliver error notification: %@", error);
             }
           }];
}

static void sf_write_error(char *buf, int buf_len, NSString *msg) {
  if (buf == NULL || buf_len <= 0 || msg == nil) {
    return;
  }
  const char *cstr = [msg UTF8String];
  if (cstr != NULL) {
    snprintf(buf, (size_t)buf_len, "%s", cstr);
  }
}

bool sf_notifications_send_test(char *error_buf, int error_buf_len) {
  if (error_buf != NULL && error_buf_len > 0) {
    error_buf[0] = '\0';
  }
  if ([[NSBundle mainBundle] bundleIdentifier] == nil) {
    sf_write_error(error_buf, error_buf_len, @"Process has no bundleIdentifier");
    return false;
  }

  @try {
    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    dispatch_semaphore_t authSem = dispatch_semaphore_create(0);
    __block BOOL authGranted = NO;
    __block NSString *authError = nil;

    [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert |
                                             UNAuthorizationOptionSound)
                          completionHandler:^(BOOL granted, NSError *_Nullable error) {
                            authGranted = granted;
                            if (error != nil) {
                              authError = error.localizedDescription;
                            }
                            dispatch_semaphore_signal(authSem);
                          }];
    dispatch_semaphore_wait(authSem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC));

    if (authError != nil) {
      sf_write_error(error_buf, error_buf_len, authError);
      return false;
    }
    if (!authGranted) {
      sf_write_error(error_buf, error_buf_len,
                     @"Notification permission denied in macOS System Settings.");
      return false;
    }

    UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
    content.title = @"KlingKrunk Notifications Enabled";
    content.subtitle = @"KlingKrunk";
    content.body = @"macOS notifications are working for PR updates.";
    content.sound = [UNNotificationSound defaultSound];
    content.categoryIdentifier = @"PR_MERGED_CATEGORY";
    content.userInfo = @{ @"task_id" : @(0) };

    UNNotificationRequest *request =
        [UNNotificationRequest requestWithIdentifier:@"sf-test-notification"
                                             content:content
                                             trigger:nil];

    dispatch_semaphore_t sendSem = dispatch_semaphore_create(0);
    __block NSString *sendError = nil;
    [center addNotificationRequest:request
             withCompletionHandler:^(NSError *_Nullable error) {
               if (error != nil) {
                 sendError = error.localizedDescription;
               }
               dispatch_semaphore_signal(sendSem);
             }];
    dispatch_semaphore_wait(sendSem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC));

    if (sendError != nil) {
      sf_write_error(error_buf, error_buf_len, sendError);
      return false;
    }
    return true;
  } @catch (NSException *exception) {
    sf_write_error(error_buf, error_buf_len, exception.reason ?: exception.name);
    return false;
  }
}

void sf_activate_app(void) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSApplication *app = [NSApplication sharedApplication];
    if (app != nil) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
      [app activateIgnoringOtherApps:YES];
#pragma clang diagnostic pop
    }
  });
}
