// The extension's native half: reads and writes ~/Margin/pages, and nothing else.
#import <Foundation/Foundation.h>
#import <SafariServices/SafariServices.h>
#import <pwd.h>

@interface SafariWebExtensionHandler : NSObject <NSExtensionRequestHandling>
@end

static NSURL *Root(void) {
  // The sandbox's own home is a container, so ask for the real one.
  NSString *home = @(getpwuid(getuid())->pw_dir);
  return [NSURL fileURLWithPath:[home stringByAppendingPathComponent:@"Margin"] isDirectory:YES];
}
static BOOL Matches(id value, NSString *pattern) {
  if (![value isKindOfClass:NSString.class]) return NO;
  NSRange all = NSMakeRange(0, [value length]);
  NSRegularExpression *regex = [NSRegularExpression regularExpressionWithPattern:pattern options:0 error:nil];
  return NSEqualRanges([regex rangeOfFirstMatchInString:value options:0 range:all], all) && all.length > 0;
}
static NSDictionary *Fail(NSString *text) { return @{@"error" : text ?: @"Unknown error"}; }

static NSDictionary *Answer(NSDictionary *m) {
  NSFileManager *files = NSFileManager.defaultManager;
  NSURL *pages = [Root() URLByAppendingPathComponent:@"pages" isDirectory:YES];
  NSString *op = m[@"op"];
  NSError *error = nil;

  if ([op isEqual:@"list"]) {
    NSMutableArray *records = [NSMutableArray array];
    for (NSURL *folder in [files contentsOfDirectoryAtURL:pages includingPropertiesForKeys:nil options:NSDirectoryEnumerationSkipsHiddenFiles error:nil]) {
      NSData *data = [NSData dataWithContentsOfURL:[folder URLByAppendingPathComponent:@"notes.json"]];
      id record = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
      if ([record isKindOfClass:NSDictionary.class]) [records addObject:record];
    }
    return @{@"records" : records};
  }

  NSURL *names = [Root() URLByAppendingPathComponent:@"projects.json"];
  if ([op isEqual:@"getProjects"]) {
    NSData *data = [NSData dataWithContentsOfURL:names];
    id list = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    return @{@"names" : [list isKindOfClass:NSArray.class] ? list : @[]};
  }
  if ([op isEqual:@"putProjects"]) {
    if (![m[@"names"] isKindOfClass:NSArray.class]) return Fail(@"No names");
    NSData *data = [NSJSONSerialization dataWithJSONObject:m[@"names"] options:NSJSONWritingPrettyPrinted error:&error];
    return data && [data writeToURL:names options:NSDataWritingAtomic error:&error] ? @{@"ok" : @YES} : Fail(error.localizedDescription);
  }

  if (!Matches(m[@"id"], @"[a-z0-9-]{1,80}")) return Fail(@"Bad page id");

  // Questions go to helper/ask.py as files, and its answers come back the same way.
  NSURL *asks = [Root() URLByAppendingPathComponent:@"asks" isDirectory:YES];
  NSURL *question = [asks URLByAppendingPathComponent:[m[@"id"] stringByAppendingString:@".ask.json"]];
  if ([op isEqual:@"ask"]) {
    if (![m[@"question"] isKindOfClass:NSDictionary.class]) return Fail(@"No question");
    NSData *data = [NSJSONSerialization dataWithJSONObject:m[@"question"] options:0 error:&error];
    if (!data || ![files createDirectoryAtURL:asks withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions : @0700} error:&error] ||
        ![data writeToURL:question options:NSDataWritingAtomic error:&error])
      return Fail(error.localizedDescription);
    return @{@"ok" : @YES};
  }
  if ([op isEqual:@"answer"]) {
    NSURL *file = [asks URLByAppendingPathComponent:[m[@"id"] stringByAppendingString:@".answer.json"]];
    NSData *data = [NSData dataWithContentsOfURL:file];
    id answer = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    if (!answer) return @{@"taken" : @(![files fileExistsAtPath:question.path])};
    [files removeItemAtURL:file error:nil];
    return @{@"answer" : answer, @"taken" : @YES};
  }
  NSURL *folder = [pages URLByAppendingPathComponent:m[@"id"] isDirectory:YES];
  NSURL *notes = [folder URLByAppendingPathComponent:@"notes.json"];

  if ([op isEqual:@"get"]) {
    if (![files fileExistsAtPath:notes.path]) return @{@"ok" : @YES};
    NSData *data = [NSData dataWithContentsOfURL:notes options:0 error:&error];
    id record = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:&error] : nil;
    // A file that can't be read is an error, never "no notes", which would then be written over it.
    return record ? @{@"record" : record} : Fail(error.localizedDescription);
  }
  if ([op isEqual:@"put"]) {
    if (![m[@"record"] isKindOfClass:NSDictionary.class]) return Fail(@"No record");
    NSData *data = [NSJSONSerialization dataWithJSONObject:m[@"record"] options:NSJSONWritingPrettyPrinted error:&error];
    if (!data || ![files createDirectoryAtURL:folder withIntermediateDirectories:YES attributes:nil error:&error] ||
        ![data writeToURL:notes options:NSDataWritingAtomic error:&error])
      return Fail(error.localizedDescription);
    return @{@"ok" : @YES};
  }
  if ([op isEqual:@"trash"]) {
    NSURL *removed = [Root() URLByAppendingPathComponent:@"Removed" isDirectory:YES];
    NSString *name = [NSString stringWithFormat:@"%@-%.0f", m[@"id"], NSDate.date.timeIntervalSince1970];
    if (![files createDirectoryAtURL:removed withIntermediateDirectories:YES attributes:nil error:&error] ||
        ![files moveItemAtURL:folder toURL:[removed URLByAppendingPathComponent:name] error:&error])
      return Fail(error.localizedDescription);
    return @{@"ok" : @YES};
  }

  if (!Matches(m[@"file"], @"[a-z0-9-]{1,60}\\.html")) return Fail(@"Bad file name");
  NSURL *file = [folder URLByAppendingPathComponent:m[@"file"]];

  if ([op isEqual:@"chunk"]) {
    // Written beside the last copy, which it replaces only once it's whole.
    NSURL *part = [file URLByAppendingPathExtension:@"part"];
    if (![m[@"text"] isKindOfClass:NSString.class]) return Fail(@"No text");
    if ([m[@"first"] boolValue]) {
      if (![files createDirectoryAtURL:folder withIntermediateDirectories:YES attributes:nil error:&error] ||
          ![NSData.data writeToURL:part options:0 error:&error])
        return Fail(error.localizedDescription);
    }
    NSFileHandle *handle = [NSFileHandle fileHandleForWritingToURL:part error:&error];
    if (!handle || ![handle seekToEndReturningOffset:nil error:&error] ||
        ![handle writeData:[m[@"text"] dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:YES] error:&error] ||
        ![handle closeAndReturnError:&error])
      return Fail(error.localizedDescription);
    if ([m[@"last"] boolValue] && rename(part.fileSystemRepresentation, file.fileSystemRepresentation) != 0)
      return Fail(@(strerror(errno)));
    return @{@"ok" : @YES};
  }
  if ([op isEqual:@"read"]) {
    NSFileHandle *handle = [NSFileHandle fileHandleForReadingFromURL:file error:&error];
    unsigned long long size = 0;
    if (!handle || ![handle seekToEndReturningOffset:&size error:&error] ||
        ![handle seekToOffset:[m[@"offset"] unsignedLongLongValue] error:&error])
      return Fail(error.localizedDescription);
    NSData *data = [handle readDataUpToLength:1500000 error:&error];
    if (!data) return Fail(error.localizedDescription);
    return @{@"data" : [data base64EncodedStringWithOptions:0], @"size" : @(size)};
  }
  return Fail(@"Unknown request");
}

@implementation SafariWebExtensionHandler
- (void)beginRequestWithExtensionContext:(NSExtensionContext *)context {
  NSExtensionItem *item = context.inputItems.firstObject;
  id message = item.userInfo[SFExtensionMessageKey];
  NSExtensionItem *response = [NSExtensionItem new];
  NSDictionary *answer = [message isKindOfClass:NSDictionary.class] ? Answer(message) : Fail(@"Bad request");
  response.userInfo = @{SFExtensionMessageKey : answer};
  [context completeRequestReturningItems:@[ response ] completionHandler:nil];
}
@end
